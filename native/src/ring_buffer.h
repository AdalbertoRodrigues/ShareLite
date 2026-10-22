#pragma once

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <vector>

// Single-producer / single-consumer lock-free ring buffer of floats.
// Producer: a capture thread. Consumer: the mixer thread.
class FloatRing {
 public:
  explicit FloatRing(size_t capacity_pow2) : buffer_(capacity_pow2), mask_(capacity_pow2 - 1) {}

  size_t Size() const {
    return write_.load(std::memory_order_acquire) - read_.load(std::memory_order_acquire);
  }

  size_t Capacity() const { return buffer_.size(); }

  // Writes as much as fits; returns the number of floats written.
  size_t Write(const float* data, size_t count) {
    const size_t w = write_.load(std::memory_order_relaxed);
    const size_t r = read_.load(std::memory_order_acquire);
    const size_t space = buffer_.size() - (w - r);
    const size_t n = std::min(count, space);
    for (size_t i = 0; i < n; i++) buffer_[(w + i) & mask_] = data[i];
    write_.store(w + n, std::memory_order_release);
    return n;
  }

  // Writes `count` zeros (silent packets).
  size_t WriteSilence(size_t count) {
    const size_t w = write_.load(std::memory_order_relaxed);
    const size_t r = read_.load(std::memory_order_acquire);
    const size_t n = std::min(count, buffer_.size() - (w - r));
    for (size_t i = 0; i < n; i++) buffer_[(w + i) & mask_] = 0.0f;
    write_.store(w + n, std::memory_order_release);
    return n;
  }

  // Adds up to `count` floats into `out` (mixing); returns how many were read.
  size_t ReadAdd(float* out, size_t count) {
    const size_t r = read_.load(std::memory_order_relaxed);
    const size_t w = write_.load(std::memory_order_acquire);
    const size_t n = std::min(count, w - r);
    for (size_t i = 0; i < n; i++) out[i] += buffer_[(r + i) & mask_];
    read_.store(r + n, std::memory_order_release);
    return n;
  }

  // Drops `count` floats from the read side (consumer only).
  void Skip(size_t count) {
    const size_t r = read_.load(std::memory_order_relaxed);
    const size_t w = write_.load(std::memory_order_acquire);
    read_.store(r + std::min(count, w - r), std::memory_order_release);
  }

 private:
  std::vector<float> buffer_;
  const size_t mask_;
  std::atomic<size_t> write_{0};
  std::atomic<size_t> read_{0};
};
