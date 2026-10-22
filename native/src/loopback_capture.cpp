#include "loopback_capture.h"

#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <avrt.h>
#include <mmdeviceapi.h>
#include <wrl/client.h>
#include <wrl/implements.h>

#include <vector>

using Microsoft::WRL::ComPtr;

namespace {

std::string HrMessage(const char* what, HRESULT hr) {
  char buf[96];
  snprintf(buf, sizeof(buf), "%s failed (0x%08lX)", what, static_cast<unsigned long>(hr));
  return buf;
}

// Completion handler for ActivateAudioInterfaceAsync. Must be agile (FtmBase).
class ActivationHandler
    : public Microsoft::WRL::RuntimeClass<Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>,
                                          Microsoft::WRL::FtmBase, IActivateAudioInterfaceCompletionHandler> {
 public:
  ActivationHandler() { done_ = CreateEventW(nullptr, TRUE, FALSE, nullptr); }
  ~ActivationHandler() override { CloseHandle(done_); }

  STDMETHOD(ActivateCompleted)(IActivateAudioInterfaceAsyncOperation* op) override {
    HRESULT hr_activate = E_FAIL;
    ComPtr<IUnknown> unknown;
    HRESULT hr = op->GetActivateResult(&hr_activate, &unknown);
    result_ = FAILED(hr) ? hr : hr_activate;
    if (SUCCEEDED(result_)) result_ = unknown.As(&client_);
    SetEvent(done_);
    return S_OK;
  }

  bool Wait(DWORD ms) const { return WaitForSingleObject(done_, ms) == WAIT_OBJECT_0; }
  HRESULT Result() const { return result_; }
  ComPtr<IAudioClient> Client() const { return client_; }

 private:
  HANDLE done_;
  HRESULT result_ = E_PENDING;
  ComPtr<IAudioClient> client_;
};

WAVEFORMATEX MakeFormat(bool is_float) {
  WAVEFORMATEX f{};
  f.wFormatTag = is_float ? WAVE_FORMAT_IEEE_FLOAT : WAVE_FORMAT_PCM;
  f.nChannels = kChannels;
  f.nSamplesPerSec = kSampleRate;
  f.wBitsPerSample = is_float ? 32 : 16;
  f.nBlockAlign = static_cast<WORD>(f.nChannels * f.wBitsPerSample / 8);
  f.nAvgBytesPerSec = f.nSamplesPerSec * f.nBlockAlign;
  return f;
}

}  // namespace

struct LoopbackCapture::Impl {
  ComPtr<IAudioClient> client;
  ComPtr<IAudioCaptureClient> capture;
  HANDLE event = nullptr;
  bool is_float = true;
};

// 2^17 floats = ~1.36 s of 48 kHz stereo: plenty of slack for the mixer.
LoopbackCapture::LoopbackCapture(DWORD target_pid, Mode mode)
    : target_pid_(target_pid), mode_(mode), ring_(1 << 17), impl_(std::make_unique<Impl>()) {}

LoopbackCapture::~LoopbackCapture() {
  Stop();
  if (impl_->event) CloseHandle(impl_->event);
}

bool LoopbackCapture::Start() {
  AUDIOCLIENT_ACTIVATION_PARAMS params{};
  params.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
  params.ProcessLoopbackParams.TargetProcessId = target_pid_;
  params.ProcessLoopbackParams.ProcessLoopbackMode = mode_ == Mode::IncludeTree
                                                         ? PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE
                                                         : PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE;
  PROPVARIANT prop{};
  prop.vt = VT_BLOB;
  prop.blob.cbSize = sizeof(params);
  prop.blob.pBlobData = reinterpret_cast<BYTE*>(&params);

  auto handler = Microsoft::WRL::Make<ActivationHandler>();
  ComPtr<IActivateAudioInterfaceAsyncOperation> op;
  HRESULT hr = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient), &prop,
                                           handler.Get(), &op);
  if (FAILED(hr)) {
    error_ = HrMessage("ActivateAudioInterfaceAsync", hr);
    return false;
  }
  if (!handler->Wait(5000)) {
    error_ = "audio activation timed out";
    return false;
  }
  if (FAILED(handler->Result())) {
    error_ = HrMessage("process loopback activation", handler->Result());
    return false;
  }
  impl_->client = handler->Client();

  // Process loopback has no mix format (GetMixFormat is not implemented):
  // ask for 48 kHz stereo float and let AUTOCONVERTPCM resample; fall back to 16-bit.
  const DWORD flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK |
                      AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
  const REFERENCE_TIME buffer_duration = 200000;  // 20 ms
  WAVEFORMATEX format = MakeFormat(true);
  hr = impl_->client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, buffer_duration, 0, &format, nullptr);
  if (FAILED(hr)) {
    // A client cannot be re-initialized: activate a fresh one for the 16-bit attempt.
    auto handler2 = Microsoft::WRL::Make<ActivationHandler>();
    ComPtr<IActivateAudioInterfaceAsyncOperation> op2;
    if (FAILED(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient), &prop,
                                           handler2.Get(), &op2)) ||
        !handler2->Wait(5000) || FAILED(handler2->Result())) {
      error_ = HrMessage("IAudioClient::Initialize (float)", hr);
      return false;
    }
    impl_->client = handler2->Client();
    format = MakeFormat(false);
    impl_->is_float = false;
    hr = impl_->client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, buffer_duration, 0, &format, nullptr);
    if (FAILED(hr)) {
      error_ = HrMessage("IAudioClient::Initialize", hr);
      return false;
    }
  }

  hr = impl_->client->GetService(IID_PPV_ARGS(&impl_->capture));
  if (FAILED(hr)) {
    error_ = HrMessage("GetService(IAudioCaptureClient)", hr);
    return false;
  }
  impl_->event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  hr = impl_->client->SetEventHandle(impl_->event);
  if (FAILED(hr)) {
    error_ = HrMessage("SetEventHandle", hr);
    return false;
  }
  hr = impl_->client->Start();
  if (FAILED(hr)) {
    error_ = HrMessage("IAudioClient::Start", hr);
    return false;
  }

  running_ = true;
  thread_ = std::thread([this] { CaptureLoop(); });
  return true;
}

void LoopbackCapture::Stop() {
  if (!running_.exchange(false)) return;
  if (impl_->event) SetEvent(impl_->event);
  if (thread_.joinable()) thread_.join();
  if (impl_->client) impl_->client->Stop();
}

void LoopbackCapture::CaptureLoop() {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  DWORD task_index = 0;
  HANDLE mmcss = AvSetMmThreadCharacteristicsW(L"Pro Audio", &task_index);

  std::vector<float> convert;
  while (running_) {
    if (WaitForSingleObject(impl_->event, 200) != WAIT_OBJECT_0) continue;
    UINT32 packet = 0;
    while (running_ && SUCCEEDED(impl_->capture->GetNextPacketSize(&packet)) && packet > 0) {
      BYTE* data = nullptr;
      UINT32 frames = 0;
      DWORD flags = 0;
      if (FAILED(impl_->capture->GetBuffer(&data, &frames, &flags, nullptr, nullptr))) break;
      const size_t samples = static_cast<size_t>(frames) * kChannels;
      if (flags & AUDCLNT_BUFFERFLAGS_SILENT) {
        ring_.WriteSilence(samples);
      } else if (impl_->is_float) {
        ring_.Write(reinterpret_cast<const float*>(data), samples);
      } else {
        convert.resize(samples);
        const int16_t* pcm = reinterpret_cast<const int16_t*>(data);
        for (size_t i = 0; i < samples; i++) convert[i] = pcm[i] / 32768.0f;
        ring_.Write(convert.data(), samples);
      }
      impl_->capture->ReleaseBuffer(frames);
    }
  }

  if (mmcss) AvRevertMmThreadCharacteristics(mmcss);
  CoUninitialize();
}
