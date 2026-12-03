# apitool desktop

[English](README.md) | [日本語](README.ja.md)

A desktop application for apitool. You fill in the spec of one API endpoint as a form, and the application writes the spec file (YAML). From that file it generates the API documents, the validation code and the test code.

The application runs the apitool core in `../src`, so it produces the same files as the `apitool` command.

## Use

1. Fill in the form. The list at its left switches between **General**, **Input Parameters**, **Validation Rules** and **Response**, and the pane at the right shows the YAML the form writes.
2. Save the document as `<endpoint>.yaml`, or open an existing spec file.
3. Select **Generate** on the ribbon, then choose the target items, the languages and an output folder.

The application writes the documents to `docs` in the output folder and the code of each language to `typescript`, `python` and `java`.

**General** also has the fields **Language** and **Platform**, which write the keys `language` and `platform` of the spec file. The first option of each field leaves the key out of the file.

- **Language** (TypeScript, Python or Java): when no language is ticked, the Generate dialog opens with this language ticked.
- **Platform** (AWS Lambda or Azure Functions): the generation also writes the handler of that platform for each chosen language. **Validation code** adds the handler, such as `typescript/<endpoint>.aws-lambda.ts`, and **Test code** adds the handler tests and the request case file `<endpoint>.requests.json`.

[Handlers](../docs/spec-format.md#handlers) describes the handler and its files.

Error messages about a spec are in English, as apitool prints them. The window shows Japanese or English: choose the display language under **File** > **Options**.

The application does not open a spec file that holds a key or a value the form has no field for, and it lists each such place. Comments in a spec file are removed when the form saves it. For that reason the application asks before it opens a file with comments.

## Development

This folder builds against the repository root, so clone the whole repository.

```bash
cd desktop
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the application for development. |
| `npm run typecheck` | Checks the TypeScript code. |
| `npm test` | Runs the unit tests. |
| `npm run test:e2e` | Builds the application and runs the end-to-end tests with the window hidden. |
| `npm run notices` | Writes the licence notices of the bundled libraries to `THIRD-PARTY-NOTICES.txt`. |
| `npm run package` | Builds the portable exe in `dist`. |
| `npm run package:test` | Builds the test flavour for the end-to-end tests in `dist-test`. |

## Distribution

Distribute `apitool-<version>-portable.exe` from `dist`. The exe runs without installation, and you update it by replacing it with the new one.

The display language is stored in `%APPDATA%\apitool\settings.json`.
