param([int]$ApplicationPid, [string]$Invitation, [string]$Origin)
$ErrorActionPreference = 'Stop'

# The common file picker on Server editions only exposes part of its controls to UI Automation.
# Address the native dialogs owned by this specific test process, without using the keyboard or desktop focus.
Add-Type @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class ClientTestDialog {
    public delegate bool Visit(IntPtr handle, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visit callback, IntPtr data);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr handle, out int pid);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr handle, uint flag);
    [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr handle);
    [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr handle);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr handle, StringBuilder text, int size);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr handle, uint msg, IntPtr wp, StringBuilder lp);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")] static extern IntPtr SetText(IntPtr handle, uint msg, IntPtr wp, string text);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool PostMessage(IntPtr handle, uint msg, IntPtr wp, IntPtr lp);
    public static string Class(IntPtr handle) {
        var text = new StringBuilder(128);
        GetClassName(handle, text, text.Capacity);
        return text.ToString();
    }
    public static string Text(IntPtr handle) {
        var text = new StringBuilder(1024);
        SendMessage(handle, 13, (IntPtr)text.Capacity, text);
        return text.ToString();
    }
    public static IntPtr[] Dialogs(int pid) {
        var handles = new List<IntPtr>();
        EnumWindows((h, _) => {
            if (Class(h) != "#32770") return true;
            for (var win = h; win != IntPtr.Zero; win = GetWindow(win, 4)) {
                int owner;
                GetWindowThreadProcessId(win, out owner);
                if (owner == pid) { handles.Add(h); break; }
            }
            return true;
        }, IntPtr.Zero);
        return handles.ToArray();
    }
    public static IntPtr[] Children(IntPtr dialog) {
        var handles = new List<IntPtr>();
        EnumChildWindows(dialog, (h, _) => { handles.Add(h); return true; }, IntPtr.Zero);
        return handles.ToArray();
    }
    public static bool FileNameEdit(IntPtr handle) {
        if (Class(handle) != "Edit") return false;
        for (var parent = handle; parent != IntPtr.Zero; parent = GetParent(parent)) {
            if (GetDlgCtrlID(parent) == 1148 || GetDlgCtrlID(parent) == 1152) return true;
            if (Class(parent) == "#32770") break;
        }
        return false;
    }
    public static void SetFileName(IntPtr edit, string name) {
        SetText(edit, 12, IntPtr.Zero, name);
        if (Text(edit) != name) throw new Exception("The selected file name was not entered.");
    }
}
'@

function Wait-Dialog([string]$Step, [scriptblock]$Check) {
  $end = (Get-Date).AddSeconds(25)
  $seen = [System.Collections.Generic.HashSet[string]]::new()
  do {
    foreach ($dialog in [ClientTestDialog]::Dialogs($ApplicationPid)) {
      $title = [ClientTestDialog]::Text($dialog)
      $children = [ClientTestDialog]::Children($dialog)
      foreach ($child in $children) {
        [void]$seen.Add("$title / $([ClientTestDialog]::Class($child)) / $([ClientTestDialog]::GetDlgCtrlID($child)) / $([ClientTestDialog]::Text($child))")
      }
      if (& $Check $dialog $title $children) { Write-Host $Step; return }
    }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $end)
  throw "Timed out during $Step. Controls: $($seen -join ' | ')"
}

Wait-Dialog 'Selecting the invitation file' {
  param($dialog, $title, $children)
  if ($title -ne 'Open invitation') { return $false }
  $edit = $children | Where-Object { [ClientTestDialog]::FileNameEdit($_) } | Select-Object -First 1
  $open = $children | Where-Object { [ClientTestDialog]::GetDlgCtrlID($_) -eq 1 -and [ClientTestDialog]::Class($_) -eq 'Button' } | Select-Object -First 1
  if ($edit -and $open) {
    [ClientTestDialog]::SetFileName($edit, $Invitation)
    return [ClientTestDialog]::PostMessage($dialog, 273, [IntPtr]1, $open)
  }
  return $false
}

Wait-Dialog 'Confirming the test server' {
  param($dialog, $title, $children)
  $message = $children | Where-Object { [ClientTestDialog]::Text($_).Contains($Origin) } | Select-Object -First 1
  $button = $children | Where-Object { [ClientTestDialog]::Class($_) -eq 'Button' -and [ClientTestDialog]::Text($_).Replace('&','') -eq 'Continue' } | Select-Object -First 1
  if ($message -and $button) { return [ClientTestDialog]::PostMessage($button, 245, [IntPtr]::Zero, [IntPtr]::Zero) }
  return $false
}
