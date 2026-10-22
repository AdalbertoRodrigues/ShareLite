#pragma once

#include <windows.h>

#include <atomic>
#include <memory>
#include <string>
#include <thread>

#include "ring_buffer.h"

constexpr UINT32 kSampleRate = 48000;
constexpr UINT32 kChannels = 2;

// One WASAPI process-loopback client (AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK)
// capturing the audio of a process tree as 48 kHz stereo float into a ring buffer.
class LoopbackCapture {
 public:
  enum class Mode { IncludeTree, ExcludeTree };

  LoopbackCapture(DWORD target_pid, Mode mode);
  ~LoopbackCapture();

  LoopbackCapture(const LoopbackCapture&) = delete;
  LoopbackCapture& operator=(const LoopbackCapture&) = delete;

  // Activates and starts the client. Returns false (with Error()) on failure.
  bool Start();
  void Stop();

  DWORD TargetPid() const { return target_pid_; }
  const std::string& Error() const { return error_; }
  FloatRing& Ring() { return ring_; }

  // Mixer-side state (only touched by the mixer thread).
  bool primed = false;

 private:
  void CaptureLoop();

  DWORD target_pid_;
  Mode mode_;
  std::string error_;
  FloatRing ring_;
  struct Impl;
  std::unique_ptr<Impl> impl_;
  std::thread thread_;
  std::atomic<bool> running_{false};
};
