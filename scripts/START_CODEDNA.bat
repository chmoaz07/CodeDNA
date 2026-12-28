@echo off
title CodeDNA
node "%~dp0..\server\defense.cjs" start %*
exit /b %errorlevel%
