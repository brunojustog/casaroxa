@echo off
title Casa Roxa - credencial da OpenAI
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\enroll-openai-key.ps1"
