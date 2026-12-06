# Obfuscated extension package

Run `.extension-builduild-obfuscated.ps1` in PowerShell from the project folder to create `extension-obfuscated` and `erapor-autofill-obfuscated.zip`.

The build copies the extension files into a separate release folder and obfuscates the app scripts. It leaves the source files untouched and does not include the Worker or admin dashboard secrets. This only discourages casual reading; it is not encryption and can be reversed by a determined user.
