#include <napi.h>
#include <windows.h>

#include <cstring>
#include <memory>

#include "capture_engine.h"
#include "process_tree.h"

namespace {

constexpr DWORD kMinBuild = 20348;  // first build with process loopback capture

DWORD WindowsBuild() {
  using RtlGetVersionFn = LONG(WINAPI*)(PRTL_OSVERSIONINFOW);
  auto fn = reinterpret_cast<RtlGetVersionFn>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion"));
  RTL_OSVERSIONINFOW info{};
  info.dwOSVersionInfoSize = sizeof(info);
  if (fn && fn(&info) == 0) return info.dwBuildNumber;
  return 0;
}

HWND ParseHwnd(const Napi::Value& value) {
  if (value.IsString()) return reinterpret_cast<HWND>(static_cast<uintptr_t>(std::stoull(value.As<Napi::String>())));
  if (value.IsNumber()) return reinterpret_cast<HWND>(static_cast<uintptr_t>(value.As<Napi::Number>().Int64Value()));
  throw Napi::TypeError::New(value.Env(), "hwnd must be a string or a number");
}

Napi::Array ProcList(Napi::Env env, const std::vector<ProcEntry>& list) {
  Napi::Array arr = Napi::Array::New(env, list.size());
  for (size_t i = 0; i < list.size(); i++) {
    Napi::Object o = Napi::Object::New(env);
    o.Set("pid", list[i].pid);
    o.Set("name", ToUtf8(list[i].name));
    arr.Set(static_cast<uint32_t>(i), o);
  }
  return arr;
}

Napi::Value IsSupported(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  const DWORD build = WindowsBuild();
  Napi::Object out = Napi::Object::New(env);
  out.Set("supported", build >= kMinBuild);
  out.Set("build", build);
  out.Set("minBuild", kMinBuild);
  return out;
}

// windowProcess(hwnd) -> { pid, name, rootPid, rootName } | null
Napi::Value WindowProcess(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  DWORD pid = ProcessForWindow(ParseHwnd(info[0]));
  if (!pid) return env.Null();
  ProcessSnapshot snap = ProcessSnapshot::Take();
  const ProcessInfo* self = snap.Find(pid);
  DWORD root = snap.SameExecutableRoot(pid, {});
  const ProcessInfo* root_info = snap.Find(root);
  Napi::Object out = Napi::Object::New(env);
  out.Set("pid", pid);
  out.Set("name", self ? ToUtf8(self->name) : "");
  out.Set("rootPid", root);
  out.Set("rootName", root_info ? ToUtf8(root_info->name) : "");
  return out;
}

// audioSessions() -> [{ pid, name }] of processes with a live audio session.
Napi::Value AudioSessions(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  // Runs on the JS thread; make sure COM is usable there (MTA, or whatever is already set).
  HRESULT co = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  std::vector<DWORD> pids = EnumerateAudioSessionPids();
  if (SUCCEEDED(co)) CoUninitialize();
  ProcessSnapshot snap = ProcessSnapshot::Take();
  std::vector<ProcEntry> list;
  for (DWORD pid : pids) {
    const ProcessInfo* p = snap.Find(pid);
    list.push_back({pid, p ? p->name : L"?"});
  }
  return ProcList(env, list);
}

class AudioCapture : public Napi::ObjectWrap<AudioCapture> {
 public:
  static Napi::Function Init(Napi::Env env) {
    return DefineClass(env, "AudioCapture", {InstanceMethod<&AudioCapture::Stop>("stop")});
  }

  // new AudioCapture(options, onData(Float32Array), onStatus(status))
  explicit AudioCapture(const Napi::CallbackInfo& info) : Napi::ObjectWrap<AudioCapture>(info) {
    Napi::Env env = info.Env();
    if (info.Length() < 3 || !info[0].IsObject() || !info[1].IsFunction() || !info[2].IsFunction()) {
      throw Napi::TypeError::New(env, "expected (options, onData, onStatus)");
    }
    Napi::Object opts = info[0].As<Napi::Object>();
    EngineOptions options;
    const std::string mode = opts.Get("mode").ToString();
    if (mode == "window") {
      options.mode = EngineOptions::Mode::Window;
      options.hwnd = ParseHwnd(opts.Get("hwnd"));
    } else if (mode == "screen") {
      options.mode = EngineOptions::Mode::Screen;
    } else {
      throw Napi::TypeError::New(env, "mode must be 'window' or 'screen'");
    }
    if (opts.Has("excludeNames") && opts.Get("excludeNames").IsArray()) {
      Napi::Array names = opts.Get("excludeNames").As<Napi::Array>();
      for (uint32_t i = 0; i < names.Length(); i++) {
        options.exclude_names.push_back(FromUtf8(names.Get(i).ToString()));
      }
    }
    if (opts.Has("excludePids") && opts.Get("excludePids").IsArray()) {
      Napi::Array pids = opts.Get("excludePids").As<Napi::Array>();
      for (uint32_t i = 0; i < pids.Length(); i++) {
        options.exclude_pids.push_back(pids.Get(i).ToNumber().Uint32Value());
      }
    }

    data_ = Napi::ThreadSafeFunction::New(env, info[1].As<Napi::Function>(), "sharelite-pcm", 64, 1);
    status_ = Napi::ThreadSafeFunction::New(env, info[2].As<Napi::Function>(), "sharelite-status", 0, 1);

    auto on_data = [this](const float* samples, size_t frames) {
      auto* chunk = new std::vector<float>(samples, samples + frames * kChannels);
      napi_status st = data_.NonBlockingCall(chunk, [](Napi::Env env, Napi::Function fn, std::vector<float>* c) {
        Napi::Float32Array arr = Napi::Float32Array::New(env, c->size());
        std::memcpy(arr.Data(), c->data(), c->size() * sizeof(float));
        delete c;
        fn.Call({arr});
      });
      // Queue full (JS thread busy): drop this chunk rather than block the mixer.
      if (st != napi_ok) delete chunk;
    };
    auto on_status = [this](const EngineStatus& s) {
      auto* copy = new EngineStatus(s);
      napi_status st = status_.BlockingCall(copy, [](Napi::Env env, Napi::Function fn, EngineStatus* s) {
        Napi::Object o = Napi::Object::New(env);
        o.Set("included", ProcList(env, s->included));
        o.Set("excluded", ProcList(env, s->excluded));
        o.Set("blocked", ProcList(env, s->blocked));
        if (!s->warning.empty()) o.Set("warning", s->warning);
        if (!s->error.empty()) o.Set("error", s->error);
        delete s;
        fn.Call({o});
      });
      if (st != napi_ok) delete copy;
    };

    engine_ = std::make_unique<CaptureEngine>(std::move(options), on_data, on_status);
    std::string error;
    if (!engine_->Start(&error)) {
      engine_.reset();
      data_.Release();
      status_.Release();
      throw Napi::Error::New(env, error);
    }
  }

  ~AudioCapture() override { Shutdown(); }

 private:
  Napi::Value Stop(const Napi::CallbackInfo& info) {
    Shutdown();
    return info.Env().Undefined();
  }

  void Shutdown() {
    if (!engine_) return;
    engine_->Stop();  // joins every thread: no more callbacks after this
    engine_.reset();
    data_.Release();
    status_.Release();
  }

  std::unique_ptr<CaptureEngine> engine_;
  Napi::ThreadSafeFunction data_;
  Napi::ThreadSafeFunction status_;
};

Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("isSupported", Napi::Function::New(env, IsSupported));
  exports.Set("windowProcess", Napi::Function::New(env, WindowProcess));
  exports.Set("audioSessions", Napi::Function::New(env, AudioSessions));
  exports.Set("AudioCapture", AudioCapture::Init(env));
  return exports;
}

}  // namespace

NODE_API_MODULE(sharelite_audio, Init)
