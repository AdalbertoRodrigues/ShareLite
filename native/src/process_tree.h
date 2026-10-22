#pragma once

#include <windows.h>

#include <cstdint>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

struct ProcessInfo {
  DWORD pid = 0;
  DWORD parent = 0;
  std::wstring name;   // executable file name, e.g. L"Discord.exe"
  uint64_t created = 0;  // FILETIME as integer; 0 when unknown (access denied)
};

// Point-in-time snapshot of all processes with parent/child relations.
// Parent links are validated with creation times so a recycled parent PID
// is never mistaken for the real parent.
class ProcessSnapshot {
 public:
  static ProcessSnapshot Take();

  const ProcessInfo* Find(DWORD pid) const;
  // Valid parent of `pid`, or nullptr.
  const ProcessInfo* ParentOf(DWORD pid) const;
  // `pid` and all of its descendants.
  std::unordered_set<DWORD> Subtree(DWORD pid) const;
  // PIDs whose executable name matches one of `names` (case-insensitive).
  std::vector<DWORD> FindByNames(const std::vector<std::wstring>& names) const;
  // Walks up while the parent runs the same executable (browsers, Electron
  // apps and many games render audio in child processes of one "root").
  DWORD SameExecutableRoot(DWORD pid, const std::unordered_set<DWORD>& stop_at) const;

  const std::unordered_map<DWORD, ProcessInfo>& All() const { return processes_; }

 private:
  std::unordered_map<DWORD, ProcessInfo> processes_;
  std::unordered_map<DWORD, std::vector<DWORD>> children_;
};

bool SameName(const std::wstring& a, const std::wstring& b);
std::string ToUtf8(const std::wstring& s);
std::wstring FromUtf8(const std::string& s);
