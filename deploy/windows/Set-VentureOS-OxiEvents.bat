@echo off
title VentureOS - set up the OxiEvents link
echo.
echo  Makes the secret token OxiEvents needs to send events to VentureOS, and shows it at the end.
echo  You will be asked for your SSH key passphrase once. Keep this window open.
echo.
set "ROOT=%~dp0..\.."
set "LOG=%~dp0oxievents-log.txt"
type "%ROOT%\deploy\ventureos-setoxievents.sh" | ssh ubuntu@102.204.2.229 "sudo bash -s" 2>&1 | powershell -NoProfile -Command "$input | Tee-Object -FilePath '%LOG%'"
echo.
echo  Copy the Address and the Token above and give them to the OxiEvents team. They are also saved in oxievents-log.txt here.
echo.
pause
