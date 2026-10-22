#include "process_tree.h"

#include <tlhelp32.h>

namespace {

uint64_t CreationTime(DWORD pid) {
  HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!h) return 0;
  FILETIME created{}, exited{}, kernel{}, user{};
  uint64_t value = 0;
  if (GetProcessTimes(h, &created, &exited, &kernel, &user)) {
    value = (static_cast<uint64_t>(created.dwHighDateTime) << 32) | created.dwLowDateTime;
  }
  CloseHandle(h);
  return value;
}

}  // namespace

bool SameName(const std::wstring& a, const std::wstring& b) {
  return CompareStringOrdinal(a.c_str(), static_cast<int>(a.size()), b.c_str(), static_cast<int>(b.size()), TRUE) ==
         CSTR_EQUAL;
}

std::string ToUtf8(const std::wstring& s) {
  if (s.empty()) return {};
  int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0, nullptr, nullptr);
  std::string out(n, '\0');
  WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n, nullptr, nullptr);
  return out;
}

std::wstring FromUtf8(const std::string& s) {
  if (s.empty()) return {};
  int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
  std::wstring out(n, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n);
  return out;
}

ProcessSnapshot ProcessSnapshot::Take() {
  ProcessSnapshot snap;
  HANDLE h = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (h == INVALID_HANDLE_VALUE) return snap;
  PROCESSENTRY32W entry{};
  entry.dwSize = sizeof(entry);
  if (Process32FirstW(h, &entry)) {
    do {
      ProcessInfo info;
      info.pid = entry.th32ProcessID;
      info.parent = entry.th32ParentProcessID;
      info.name = entry.szExeFile;
      info.created = CreationTime(info.pid);
      snap.processes_[info.pid] = std::move(info);
    } while (Process32NextW(h, &entry));
  }
  CloseHandle(h);

  for (const auto& [pid, info] : snap.processes_) {
    if (snap.ParentOf(pid)) snap.children_[info.parent].push_back(pid);
  }
  return snap;
}

const ProcessInfo* ProcessSnapshot::Find(DWORD pid) const {
  auto it = processes_.find(pid);
  return it == processes_.end() ? nullptr : &it->second;
}

const ProcessInfo* ProcessSnapshot::ParentOf(DWORD pid) const {
  const ProcessInfo* self = Find(pid);
  if (!self || self->parent == 0 || self->parent == pid) return nullptr;
  const ProcessInfo* parent = Find(self->parent);
  if (!parent) return nullptr;
  // A parent created after the child is a recycled PID, not the real parent.
  if (parent->created != 0 && self->created != 0 && parent->created > self->created) return nullptr;
  return parent;
}

std::unordered_set<DWORD> ProcessSnapshot::Subtree(DWORD pid) const {
  std::unordered_set<DWORD> out;
  if (!Find(pid)) return out;
  std::vector<DWORD> stack{pid};
  while (!stack.empty()) {
    DWORD current = stack.back();
    stack.pop_back();
    if (!out.insert(current).second) continue;
    auto it = children_.find(current);
    if (it != children_.end()) stack.insert(stack.end(), it->second.begin(), it->second.end());
  }
  return out;
}

std::vector<DWORD> ProcessSnapshot::FindByNames(const std::vector<std::wstring>& names) const {
  std::vector<DWORD> out;
  for (const auto& [pid, info] : processes_) {
    for (const auto& name : names) {
      if (SameName(info.name, name)) {
        out.push_back(pid);
        break;
      }
    }
  }
  return out;
}

DWORD ProcessSnapshot::SameExecutableRoot(DWORD pid, const std::unordered_set<DWORD>& stop_at) const {
  DWORD current = pid;
  for (int depth = 0; depth < 64; depth++) {
    const ProcessInfo* self = Find(current);
    const ProcessInfo* parent = ParentOf(current);
    if (!self || !parent || stop_at.count(parent->pid) || !SameName(self->name, parent->name)) break;
    current = parent->pid;
  }
  return current;
}
