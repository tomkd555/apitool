# apitool desktop

[English](README.md) | [日本語](README.ja.md)

A desktop application for apitool. You fill in the spec of one API endpoint in a form, and the application writes it to a spec file (YAML). From that file it generates the API documents, the validation code and the test code.

The application runs the apitool core in `../src`, so it produces the same files as the `apitool` command.

## Usage

1. Fill in the form. Use the list on the left of the form to switch between **General**, **Input Parameters**, **Validation Rules** and **Response**. The pane on the right shows the YAML that the form writes.
2. Save the spec file as `<endpoint>.yaml`, or open an existing one.
3. Select **Generate** on the ribbon, then choose what to generate, the languages and an output folder.

The application writes the documents to the `docs` folder in the output folder, and the code for each language to the `typescript`, `python` and `java` folders.

**General** also has the fields **Language** and **Platform**, which write the keys `language` and `platform` of the spec file. When you choose the first option of a field, the application leaves that key out of the spec file.

- **Language** (TypeScript, Python or Java): when no language is ticked yet, the Generate dialog opens with this language ticked.
- **Platform** (AWS Lambda, Azure Functions or Google Cloud Run functions): for each chosen language, the application can also generate the code that the platform runs. With **Validation code** ticked in the Generate dialog, the output includes these files:
  - TypeScript: the handler `typescript/<endpoint>.<platform>.ts` and the starter file `typescript/<endpoint>.<platform>.handler.ts`, where `<platform>` is `aws-lambda`, `azure-functions` or `google-cloud-functions`.
  - Python: the entry file, `validator.py` and `service.py` in the folder `python/<endpoint>/`. The entry file is `lambda_function.py` for AWS Lambda, `function_app.py` for Azure Functions and `main.py` for Google Cloud Run functions.
  - Java: the entry class (`<Class>Handler.java` for AWS Lambda, `<Class>Function.java` for the other two platforms) and the service class `<Class>Service.java`.

  The application leaves these files unchanged when they already exist: the TypeScript starter file, `service.py` and `<Class>Service.java`. With **Test code** ticked, the output includes the tests of the code that the platform runs. It also includes the request case file `<endpoint>.requests.json`.

[Handlers](../docs/spec-format.md#handlers) describes the handler and its files.

Error messages about a spec are in English, as apitool prints them. The window shows Japanese or English: choose the display language under **File** > **Options**.

The application does not open a spec file that holds a key or a value the form has no field for. Instead, it lists each such key and value. The application removes the comments in a spec file when it saves the file, so it asks before it opens a file with comments.

## Development

This folder builds against the repository root, so clone the whole repository.

```bash
cd desktop
npm install
npm run dev
```

This folder defines the following npm scripts.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the application for development. |
| `npm run typecheck` | Checks the TypeScript code. |
| `npm test` | Runs the unit tests. |
| `npm run test:e2e` | Builds the application and runs the end-to-end tests with the window hidden. |
| `npm run notices` | Writes the licence notices of the bundled libraries to `THIRD-PARTY-NOTICES.txt`. |
| `npm run package` | Builds the portable exe in `dist`. |
| `npm run package:test` | Builds the application in `dist-test` for the end-to-end tests to run against. |

## Distribution

Distribute `apitool-<version>-portable.exe` from `dist`. The exe runs without installation. To update the application, replace the exe with the one from the new version.

The display language is stored in `%APPDATA%\apitool\settings.json`.
