#pragma once

#include <windows.h>

#include <atomic>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "loopback_capture.h"

struct ProcEntry {
  DWORD pid = 0;
  std::wstring name;
  bool operator==(const ProcEntry& o) const { return pid == o.pid && name == o.name; }
};

struct EngineStatus {
  // Process trees currently captured (one loopback client each).
  std::vector<ProcEntry> included;
  // Running processes matched by the exclusion list (their whole tree is excluded).
  std::vector<ProcEntry> excluded;
  // Audio sessions that could not be captured without capturing an excluded process.
  std::vector<ProcEntry> blocked;
  std::string warning;
  std::string error;
  bool operator==(const EngineStatus& o) const {
    return included == o.included && excluded == o.excluded && blocked == o.blocked && warning == o.warning &&
           error == o.error;
  }
};

struct EngineOptions {
  enum class Mode { Window, Screen };
  Mode mode = Mode::Screen;
  HWND hwnd = nullptr;
  std::vector<std::wstring> exclude_names;
  std::vector<DWORD> exclude_pids;
};

// Window mode: captures the process tree that owns the window.
// Screen mode: captures every process tree with an audio session EXCEPT the
// excluded ones, by running one INCLUDE_TARGET_PROCESS_TREE client per
// allowed application and mixing them (WASAPI can only exclude ONE tree per
// client, and mixing several "exclude" clients would add the excluded
// audio back). Unknown processes are never captured (fail closed).
class CaptureEngine {
 public:
  static constexpr UINT32 kFramesPerChunk = 480;  // 10 ms at 48 kHz

  using DataCallback = std::function<void(const float* interleaved, size_t frames)>;
  using StatusCallback = std::function<void(const EngineStatus&)>;

  CaptureEngine(EngineOptions options, DataCallback on_data, StatusCallback on_status);
  ~CaptureEngine();

  bool Start(std::string* error);
  void Stop();

 private:
  void ControlLoop();
  void MixerLoop();
  void Reconcile();

  EngineOptions options_;
  DataCallback on_data_;
  StatusCallback on_status_;
  DWORD window_pid_ = 0;

  std::atomic<bool> running_{false};
  HANDLE wake_ = nullptr;
  std::thread control_;
  std::thread mixer_;

  std::mutex sources_mutex_;
  std::map<DWORD, std::shared_ptr<LoopbackCapture>> sources_;  // keyed by target pid
  std::map<DWORD, ULONGLONG> failed_at_;                         // retry back-off
  EngineStatus last_status_;
  bool status_sent_ = false;
};

// Process that renders the window (UWP frames are resolved to the app process).
DWORD ProcessForWindow(HWND hwnd);
std::vector<DWORD> EnumerateAudioSessionPids();
