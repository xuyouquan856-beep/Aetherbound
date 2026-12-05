param(
  [Parameter(Mandatory = $true)]
  [string]$Installer,
  [Parameter(Mandatory = $true)]
  [string]$ExpectedDirectory,
  [string]$InstallerArguments = '/currentuser'
)

$ErrorActionPreference = 'Stop'
if (-not ('AetherboundInstallerWindow' -as [type])) {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class AetherboundInstallerWindow {
  delegate bool WindowCallback(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr window, WindowCallback callback, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr capacity,
    StringBuilder buffer, uint flags, uint timeoutMs, out IntPtr result);

  public static string ReadDirectory(uint processId) {
    var path = new StringBuilder(1024);
    EnumWindows((parent, ignored) => {
      uint owner;
      GetWindowThreadProcessId(parent, out owner);
      if (owner != processId) return true;
      EnumChildWindows(parent, (child, unused) => {
        var type = new StringBuilder(64);
        GetClassName(child, type, type.Capacity);
        if (type.ToString() != "Edit" || !IsWindowVisible(child)) return true;
        IntPtr count;
        SendMessageTimeout(child, 0x000D, (IntPtr) path.Capacity, path, 2, 500, out count);
        return path.Length == 0;
      }, IntPtr.Zero);
      return path.Length == 0;
    }, IntPtr.Zero);
    return path.ToString();
  }
}
"@
}

$process = Start-Process -FilePath (Resolve-Path -LiteralPath $Installer).Path -ArgumentList $InstallerArguments -WindowStyle Hidden -PassThru
try {
  $deadline = [DateTime]::UtcNow.AddSeconds(15)
  do {
    $directory = [AetherboundInstallerWindow]::ReadDirectory($process.Id)
    if ($directory) { break }
    if ($process.HasExited) { throw "Installer exited before showing the directory page ($($process.ExitCode))." }
    Start-Sleep -Milliseconds 150
  } while ([DateTime]::UtcNow -lt $deadline)
  if ($directory -ne $ExpectedDirectory) { throw "Expected directory '$ExpectedDirectory', got '$directory'." }
  Write-Output "Verified installer directory '$directory'."
} finally {
  # End this probe before the installer runs any installation action.
  if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
}
