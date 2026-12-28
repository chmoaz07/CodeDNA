@echo off
title CodeDNA
node "%~dp0..\server\defense.cjs" stop
exit /b %errorlevel%
