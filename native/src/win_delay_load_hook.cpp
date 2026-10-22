// The addon links against N-API symbols of "node.exe" with /DELAYLOAD. When
// it is loaded by another host (electron.exe, ShareLite.exe), redirect that
// import to the executable that is actually running, which exports the same
// N-API functions. Same approach as node-gyp's win_delay_load_hook.cc.
#include <windows.h>

#include <delayimp.h>
#include <string.h>

static FARPROC WINAPI LoadExeHook(unsigned int event, DelayLoadInfo* info) {
  if (event != dliNotePreLoadLibrary) return nullptr;
  if (_stricmp(info->szDll, "node.exe") != 0) return nullptr;
  return reinterpret_cast<FARPROC>(GetModuleHandleW(nullptr));
}

decltype(__pfnDliNotifyHook2) __pfnDliNotifyHook2 = LoadExeHook;
