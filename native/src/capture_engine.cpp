#include "capture_engine.h"

#include <audiopolicy.h>
#include <avrt.h>
#include <mmdeviceapi.h>
#include <wrl/client.h>

#include <algorithm>
#include <set>
#include <unordered_set>

#include "process_tree.h"

using Microsoft::WRL::ComPtr;

namespace {

constexpr DWORD kPollMs = 300;
constexpr ULONGLONG kRetryMs = 5000;
constexpr size_t kChunkSamples = CaptureEngine::kFramesPerChunk * kChannels;
constexpr size_t kPrimeSamples = 2 * kChunkSamples;    // 20 ms before a source joins the mix
constexpr size_t kMaxSamples = 20 * kChunkSamples;     // above 200 ms buffered: drift, drop
constexpr size_t kTrimToSamples = 4 * kChunkSamples;   // ...down to 40 ms

// Shell / system hosts that must never become an INCLUDE_TREE target: their
// trees contain unrelated applications.
const wchar_t* const kNeverTarget[] = {
    L"explorer.exe", L"svchost.exe",      L"services.exe", L"wininit.exe", L"winlogon.exe", L"csrss.exe",
    L"smss.exe",     L"System",           L"sihost.exe",   L"dwm.exe",     L"userinit.exe", L"cmd.exe",
    L"conhost.exe",  L"WindowsTerminal.exe", L"OpenConsole.exe", L"RuntimeBroker.exe", L"audiodg.exe",
};

bool NeverTarget(const std::wstring& name) {
  for (const wchar_t* n : kNeverTarget) {
    if (SameName(name, n)) return true;
  }
  return false;
}

bool Intersects(const std::unordered_set<DWORD>& a, const std::unordered_set<DWORD>& b) {
  // (Not named small/large: "small" is a macro in the Windows RPC headers.)
  const auto& fewer = a.size() < b.size() ? a : b;
  const auto& more = a.size() < b.size() ? b : a;
  for (DWORD x : fewer) {
    if (more.count(x)) return true;
  }
  return false;
}

struct EnumWindowState {
  DWORD frame_pid;
  DWORD found;
};

BOOL CALLBACK FindAppChild(HWND child, LPARAM param) {
  auto* state = reinterpret_cast<EnumWindowState*>(param);
  DWORD pid = 0;
  GetWindowThreadProcessId(child, &pid);
  if (pid != 0 && pid != state->frame_pid) {
    state->found = pid;
    return FALSE;
  }
  return TRUE;
}

}  // namespace

DWORD ProcessForWindow(HWND hwnd) {
  if (!IsWindow(hwnd)) return 0;
  DWORD pid = 0;
  GetWindowThreadProcessId(hwnd, &pid);
  if (pid == 0) return 0;
  // UWP apps: the top-level frame belongs to ApplicationFrameHost.exe and the
  // content (and audio) to the app process hosted in a child window.
  ProcessSnapshot snap = ProcessSnapshot::Take();
  const ProcessInfo* info = snap.Find(pid);
  if (info && SameName(info->name, L"ApplicationFrameHost.exe")) {
    EnumWindowState state{pid, 0};
    EnumChildWindows(hwnd, FindAppChild, reinterpret_cast<LPARAM>(&state));
    if (state.found) pid = state.found;
  }
  return pid;
}

std::vector<DWORD> EnumerateAudioSessionPids() {
  std::set<DWORD> pids;
  ComPtr<IMMDeviceEnumerator> enumerator;
  if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&enumerator)))) {
    return {};
  }
  ComPtr<IMMDeviceCollection> devices;
  if (FAILED(enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &devices))) return {};
  UINT device_count = 0;
  devices->GetCount(&device_count);
  for (UINT d = 0; d < device_count; d++) {
    ComPtr<IMMDevice> device;
    ComPtr<IAudioSessionManager2> manager;
    ComPtr<IAudioSessionEnumerator> sessions;
    if (FAILED(devices->Item(d, &device)) ||
        FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr,
                                reinterpret_cast<void**>(manager.GetAddressOf()))) ||
        FAILED(manager->GetSessionEnumerator(&sessions))) {
      continue;
    }
    int count = 0;
    sessions->GetCount(&count);
    for (int i = 0; i < count; i++) {
      ComPtr<IAudioSessionControl> control;
      ComPtr<IAudioSessionControl2> control2;
      if (FAILED(sessions->GetSession(i, &control)) || FAILED(control.As(&control2))) continue;
      if (control2->IsSystemSoundsSession() == S_OK) continue;
      AudioSessionState state;
      if (FAILED(control->GetState(&state)) || state == AudioSessionStateExpired) continue;
      DWORD pid = 0;
      // AUDCLNT_S_NO_SINGLE_PROCESS (a success code) means a cross-process session: skip.
      if (control2->GetProcessId(&pid) == S_OK && pid != 0) pids.insert(pid);
    }
  }
  return {pids.begin(), pids.end()};
}

CaptureEngine::CaptureEngine(EngineOptions options, DataCallback on_data, StatusCallback on_status)
    : options_(std::move(options)), on_data_(std::move(on_data)), on_status_(std::move(on_status)) {}

CaptureEngine::~CaptureEngine() { Stop(); }

bool CaptureEngine::Start(std::string* error) {
  if (options_.mode == EngineOptions::Mode::Window) {
    window_pid_ = ProcessForWindow(options_.hwnd);
    if (window_pid_ == 0) {
      *error = "window not found";
      return false;
    }
  }
  wake_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  running_ = true;
  mixer_ = std::thread([this] { MixerLoop(); });
  control_ = std::thread([this] { ControlLoop(); });
  return true;
}

void CaptureEngine::Stop() {
  if (!running_.exchange(false)) return;
  if (wake_) SetEvent(wake_);
  if (control_.joinable()) control_.join();  // releases every source (see ControlLoop)
  if (mixer_.joinable()) mixer_.join();
  if (wake_) {
    CloseHandle(wake_);
    wake_ = nullptr;
  }
}

void CaptureEngine::ControlLoop() {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  while (running_) {
    Reconcile();
    WaitForSingleObject(wake_, kPollMs);
  }
  // Release the audio clients on this MTA thread, before CoUninitialize:
  // releasing them later from a thread without COM would crash.
  std::map<DWORD, std::shared_ptr<LoopbackCapture>> sources;
  {
    std::lock_guard<std::mutex> lock(sources_mutex_);
    sources.swap(sources_);
  }
  for (auto& [pid, source] : sources) source->Stop();
  sources.clear();
  CoUninitialize();
}

void CaptureEngine::Reconcile() {
  ProcessSnapshot snap = ProcessSnapshot::Take();
  EngineStatus status;

  // Everything below an excluded root (by name or PID) is excluded.
  std::vector<DWORD> excluded_roots = snap.FindByNames(options_.exclude_names);
  for (DWORD pid : options_.exclude_pids) {
    if (snap.Find(pid)) excluded_roots.push_back(pid);
  }
  std::unordered_set<DWORD> excluded;
  for (DWORD root : excluded_roots) {
    auto tree = snap.Subtree(root);
    excluded.insert(tree.begin(), tree.end());
  }
  for (DWORD root : excluded_roots) {
    const ProcessInfo* info = snap.Find(root);
    const ProcessInfo* parent = snap.ParentOf(root);
    // Report only the top of each excluded tree (not every helper process).
    if (info && !(parent && excluded.count(parent->pid))) status.excluded.push_back({root, info->name});
  }
  // The capturing process itself gets an audio session from its loopback
  // clients: never capture it, nor any ancestor whose tree contains it.
  excluded.insert(GetCurrentProcessId());

  // Picks a capture target for an audio-producing process, or 0.
  auto choose_target = [&](DWORD pid) -> DWORD {
    const ProcessInfo* info = snap.Find(pid);
    if (!info || excluded.count(pid)) return 0;
    DWORD target = snap.SameExecutableRoot(pid, excluded);
    const ProcessInfo* target_info = snap.Find(target);
    if (!target_info || NeverTarget(target_info->name) || Intersects(snap.Subtree(target), excluded)) target = pid;
    if (NeverTarget(info->name) || Intersects(snap.Subtree(target), excluded)) {
      status.blocked.push_back({pid, info->name});
      return 0;
    }
    return target;
  };

  std::set<DWORD> wanted;
  if (options_.mode == EngineOptions::Mode::Window) {
    const ProcessInfo* info = snap.Find(window_pid_);
    if (!info) {
      status.error = "window_closed";
    } else if (excluded.count(window_pid_)) {
      status.error = "excluded";
    } else if (DWORD target = choose_target(window_pid_)) {
      wanted.insert(target);
    } else {
      status.error = "excluded";
    }
  } else {
    for (DWORD pid : EnumerateAudioSessionPids()) {
      if (DWORD target = choose_target(pid)) wanted.insert(target);
    }
    // Never capture a tree twice: drop targets nested inside another target.
    std::set<DWORD> nested;
    for (DWORD outer : wanted) {
      auto tree = snap.Subtree(outer);
      for (DWORD inner : wanted) {
        if (inner != outer && tree.count(inner)) nested.insert(inner);
      }
    }
    for (DWORD n : nested) wanted.erase(n);
  }

  // Stop sources that are no longer wanted (process gone, or now unsafe).
  std::vector<std::shared_ptr<LoopbackCapture>> to_stop;
  {
    std::lock_guard<std::mutex> lock(sources_mutex_);
    for (auto it = sources_.begin(); it != sources_.end();) {
      if (!wanted.count(it->first)) {
        to_stop.push_back(it->second);
        it = sources_.erase(it);
      } else {
        ++it;
      }
    }
  }
  for (auto& s : to_stop) s->Stop();

  // Start new sources (activation may block; done outside the mixer lock).
  const ULONGLONG now = GetTickCount64();
  for (DWORD target : wanted) {
    {
      std::lock_guard<std::mutex> lock(sources_mutex_);
      if (sources_.count(target)) continue;
    }
    auto failed = failed_at_.find(target);
    if (failed != failed_at_.end() && now - failed->second < kRetryMs) continue;
    auto source = std::make_shared<LoopbackCapture>(target, LoopbackCapture::Mode::IncludeTree);
    if (source->Start()) {
      failed_at_.erase(target);
      std::lock_guard<std::mutex> lock(sources_mutex_);
      sources_[target] = source;
    } else {
      failed_at_[target] = now;
      status.warning = source->Error();
    }
  }

  {
    std::lock_guard<std::mutex> lock(sources_mutex_);
    for (const auto& [pid, source] : sources_) {
      const ProcessInfo* info = snap.Find(pid);
      status.included.push_back({pid, info ? info->name : L"?"});
    }
  }

  auto by_pid = [](const ProcEntry& a, const ProcEntry& b) { return a.pid < b.pid; };
  std::sort(status.included.begin(), status.included.end(), by_pid);
  std::sort(status.excluded.begin(), status.excluded.end(), by_pid);
  std::sort(status.blocked.begin(), status.blocked.end(), by_pid);
  if (!status_sent_ || !(status == last_status_)) {
    last_status_ = status;
    status_sent_ = true;
    on_status_(status);
  }
}

void CaptureEngine::MixerLoop() {
  DWORD task_index = 0;
  HANDLE mmcss = AvSetMmThreadCharacteristicsW(L"Pro Audio", &task_index);
  HANDLE timer = CreateWaitableTimerExW(nullptr, nullptr, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS);
  if (!timer) timer = CreateWaitableTimerW(nullptr, FALSE, nullptr);

  LARGE_INTEGER freq, now;
  QueryPerformanceFrequency(&freq);
  const LONGLONG period = freq.QuadPart / 100;  // 10 ms
  QueryPerformanceCounter(&now);
  LONGLONG next = now.QuadPart + period;
  std::vector<float> mix(kChunkSamples);

  while (running_) {
    QueryPerformanceCounter(&now);
    const LONGLONG wait = next - now.QuadPart;
    if (wait > 0) {
      LARGE_INTEGER due;
      due.QuadPart = -static_cast<LONGLONG>(wait * 10'000'000 / freq.QuadPart);
      SetWaitableTimer(timer, &due, 0, nullptr, nullptr, FALSE);
      WaitForSingleObject(timer, 100);
    }
    QueryPerformanceCounter(&now);
    if (now.QuadPart - next > 10 * period) next = now.QuadPart;  // stalled (suspend, debugger): resync
    next += period;

    std::fill(mix.begin(), mix.end(), 0.0f);
    {
      std::lock_guard<std::mutex> lock(sources_mutex_);
      for (auto& [pid, source] : sources_) {
        FloatRing& ring = source->Ring();
        size_t available = ring.Size();
        if (available > kMaxSamples) {
          ring.Skip(available - kTrimToSamples);
          available = kTrimToSamples;
        }
        if (!source->primed) {
          if (available < kPrimeSamples) continue;
          source->primed = true;
        }
        if (ring.ReadAdd(mix.data(), kChunkSamples) < kChunkSamples) source->primed = false;
      }
    }
    for (float& s : mix) s = std::clamp(s, -1.0f, 1.0f);
    on_data_(mix.data(), CaptureEngine::kFramesPerChunk);
  }

  if (timer) CloseHandle(timer);
  if (mmcss) AvRevertMmThreadCharacteristics(mmcss);
}
