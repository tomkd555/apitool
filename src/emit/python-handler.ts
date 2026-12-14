import { fromText } from "../core/json.js";
import { BINARY_TYPE, bodyForm, hasReplies, headerTypeOf, MULTIPART_TYPE, type OutputDef, type Platform, type ResponseDef, responsesOf, type Schema, type Spec, targetParts, TEXT_TYPE } from "../core/schema.js";
import { CodeWriter, featuresOf, type GeneratedFile, replyHolds } from "./code.js";
import { Imports, Names, quote, responseModelNames } from "./python.js";
import { azureRequest, googleRequest, importsOf, lambdaRequest, REQUEST_PARAMETER } from "./python-requests.js";
import { entryModule } from "./python-entries.js";
import type { CaseFile } from "./python-test-cases.js";
import { modelEntriesOf, testModule } from "./python-test-module.js";
import { lambdaFlavor } from "./python-lambda-flavor.js";
import { azureFlavor, googleFlavor } from "./python-flavors.js";

export const TITLE: { [platform in Platform]: string } = { "aws-lambda": "AWS Lambda", "azure-functions": "Azure Functions", "google-cloud-functions": "Google Cloud Run functions" };
export const ITEMS_NAME = { path: "PATH_ITEMS", query: "QUERY_ITEMS", header: "HEADER_ITEMS", cookie: "COOKIE_ITEMS" } as const;

export const bool = (value: boolean): string => (value ? "True" : "False");

/** The callbacks that answer with their own response: the rules that carry a `response`. */
export const responseRules = (spec: Spec) => spec.rules.filter((rule) => rule.response !== undefined);

/** Whether the body of a request is read as bytes: a multipart body or a body of bytes. */
export const hasByteBody = (spec: Spec): boolean => spec.locations.includes("body") && (spec.requestContentType === MULTIPART_TYPE || spec.requestContentType === BINARY_TYPE);

/** Whether the body of a request is JSON: the one case in which `_read` serves the whole body. */
export const hasJsonBody = (spec: Spec): boolean => spec.locations.includes("body") && spec.requestContentType === undefined;

export type Form = ReturnType<typeof bodyForm>;

/** The forms of the response bodies of the spec, in the order of the checks of `_encode`. */
export function bodyForms(spec: Spec): Form[] {
  const present = new Set(responsesOf(spec).flatMap(({ def }) => (def.schema ? [bodyForm(def)] : [])));
  return (["binary", "text", "json"] as const).filter((form) => present.has(form));
}

/** Whether a response body is text or bytes. */
export const hasMedia = (spec: Spec): boolean => bodyForms(spec).some((form) => form !== "json");

/** Whether a response body is bytes. */
export const hasBinaryResponse = (spec: Spec): boolean => bodyForms(spec).includes("binary");

/** Whether the handler module writes a JSON body: it does for a spec without a body, whose reply code stays the same. */
export const writesJson = (spec: Spec): boolean => bodyForms(spec).length === 0 || bodyForms(spec).includes("json");

/** The Python expression of the bytes of the response body `value` of the content type `type`. */
export function encoded(spec: Spec, type: string, value: string): string {
  const forms = bodyForms(spec);
  if (forms.length > 1) return `_encode(${type}, ${value})`;
  return forms[0] === "binary" ? value : forms[0] === "text" ? `${value}.encode()` : `to_json(${value}, exclude_none=True)`;
}

/** The function that writes a response body as bytes, for a spec whose response bodies take more than one form. */
export function encodeLines(spec: Spec): string[] {
  const forms = bodyForms(spec);
  if (forms.length < 2) return [];
  const bodies = { binary: "value", text: "value.encode()", json: "to_json(value, exclude_none=True)" };
  const types = { binary: quote(BINARY_TYPE), text: quote(`${TEXT_TYPE}; charset=utf-8`) };
  return [
    "def _encode(content_type: str, value: Any) -> bytes:",
    '    """Return the bytes of the response body ``value``, as the content type ``content_type`` writes them."""',
    ...forms.slice(0, -1).flatMap((form) => [`    if content_type == ${types[form as "binary" | "text"]}:`, `        return ${bodies[form]}`]),
    `    return ${bodies[forms[forms.length - 1] as Form]}`,
  ];
}

/** `blocks` with the block `read` cut down to what the other blocks call: `_item` goes when no block calls it, and the whole block when none reads JSON. */
export function trimmedRead(blocks: string[][], read: string[]): string[][] {
  const others = blocks.filter((block) => block !== read).map((block) => block.join("\n")).join("\n");
  const item = read.findIndex((line) => line.startsWith("def _item("));
  const calledItem = others.includes("_item(");
  const kept = calledItem ? read : read.slice(0, item - 2);
  return blocks.flatMap((block) => (block !== read ? [block] : calledItem || /_read\(|_NOT_JSON/.test(others) ? [kept] : []));
}

/** Joins top-level blocks of Python with two blank lines between them. */
export function join(blocks: string[][]): string[] {
  return blocks.flatMap((block, index) => (index === 0 ? block : ["", "", ...block]));
}

/** Whether `_answer` returns the headers and the body written, in place of the status and the value of the callback. */
export const writes = (spec: Spec): boolean => hasReplies(spec) || featuresOf(spec).typed;

/** A response of the spec as a reply class of the handler module. */
export interface Reply {
  /** The target name of the response: `accepted`, `rejected`, `rule:<id>` or the name of another response. */
  target: string;
  cls: string;
  def: ResponseDef;
  status: number | "default";
}

/** The reply class of each response of the spec, as the validator module names it: `accepted`, `rejected`, the others, then the rules with a response. */
export function replyClasses(spec: Spec): Reply[] {
  const names = responseModelNames(spec);
  const reply = (target: string, def: ResponseDef, status: number | "default"): Reply => ({ target, cls: names.get(`reply:${target}`) as string, def, status });
  const { accepted, rejected, others } = spec.output;
  return [
    reply("accepted", accepted, accepted.status),
    reply("rejected", rejected, rejected.status),
    ...others.map((other) => reply(other.name, other, other.status)),
    ...responseRules(spec).map((rule) => reply(`rule:${rule.id}`, rule.response as ResponseDef, (rule.response as OutputDef).status)),
  ];
}

/** The name of the property of the `rejected` body that the entry file fills with the reasons: the one property of an object, an array of strings. */
export function filledProperty(spec: Spec): string | undefined {
  const { schema } = spec.output.rejected;
  if (schema?.type !== "object" || schema.properties.length !== 1) return undefined;
  const [property] = schema.properties as [{ name: string; schema: Schema }];
  return property.schema.type === "array" && property.schema.items.type === "string" ? property.name : undefined;
}

/** The functions of the service file: `rejected` where the entry file cannot build the rejected response, and a function for each rule whose response has a body or headers. */
export function serviceNames(spec: Spec): { rejected: boolean; rules: Map<string, string> } {
  const { rejected } = spec.output;
  const names = new Names();
  names.take("handle");
  names.take("rejected");
  const rules = new Map<string, string>();
  for (const rule of responseRules(spec)) {
    const def = rule.response as OutputDef;
    if (def.schema !== undefined || def.headers !== undefined) rules.set(rule.id, names.take(`rule_${rule.id.replace(/[^A-Za-z0-9]+/g, "_")}`));
  }
  return { rejected: rejected.headers !== undefined || (rejected.schema !== undefined && filledProperty(spec) === undefined), rules };
}

/** The reply classes of the validator module. */
function replyClassLines(spec: Spec): string[] {
  const reply = (entry: Reply): string[] => {
    const { def } = entry;
    const { kind, name } = targetParts(entry.target);
    const named = kind === "rule" ? `the response of the rule ${name}` : `the response ${entry.target}`;
    const fields = [
      ...(entry.status === "default" ? ["    status: int"] : []),
      ...(def.schema ? ["    body: Any"] : []),
      ...(def.headers ? [def.headers.some((header) => header.required) ? "    headers: dict[str, Any]" : "    headers: dict[str, Any] | None = None"] : []),
    ];
    return ["@dataclass(frozen=True)", `class ${entry.cls}:`, `    """The reply of ${named}${replyHolds(entry.status, def.schema !== undefined, def.headers !== undefined)}."""`, ...(fields.length > 0 ? ["", ...fields] : [])];
  };
  return join(replyClasses(spec).map(reply));
}

/** The table of what the entry file writes for each reply class. */
export function planLines(spec: Spec): string[] {
  const features = featuresOf(spec);
  const plan = (entry: Reply): string => {
    const parts = [entry.status === "default" ? "None" : String(entry.status), entry.def.schema ? quote(headerTypeOf(entry.def)) : "None"];
    if (features.headers) parts.push(`[${(entry.def.headers ?? []).map((header) => (features.mixed ? `(${quote(header.name)}, ${bool(header.required)})` : quote(header.name))).join(", ")}]`);
    return `    ${entry.cls}: (${parts.join(", ")}),`;
  };
  return [
    `# What the function writes for each reply class: the status${features.given ? " (None where the reply gives it)" : ""}, the content type of the body${features.bodiless ? " (None for no body)" : ""}${features.headers ? (features.mixed ? " and the header names with whether each is required" : " and the header names") : ""}.`,
    "PLANS = {",
    ...replyClasses(spec).map(plan),
    "}",
  ];
}

/** The function that writes the response of a reply. */
export function sendLines(spec: Spec): string[] {
  const features = featuresOf(spec);
  const text = features.nonText ? "value if isinstance(value, str) else json.dumps(value)" : "str(value)";
  return [
    "def _send(reply: Any) -> tuple[int, dict[str, str], bytes]:",
    '    """Return the status, the headers and the body that write ``reply`` as its response."""',
    `    status, content_type${features.headers ? ", names" : ""} = PLANS[type(reply)]`,
    ...(features.given
      ? [
          "    if status is None:",
          "        status = reply.status",
          "        if type(status) is not int or not 100 <= status <= 599:",
          '            raise ValueError(f"The reply has the status {status!r}. Give an integer from 100 to 599.")',
        ]
      : []),
    ...(features.bodiless ? ["    headers = {}", "    if content_type is not None:", '        headers["content-type"] = content_type'] : ['    headers = {"content-type": content_type}']),
    ...(features.headers
      ? [
          '    values = getattr(reply, "headers", None) or {}',
          `    for ${features.mixed ? "name, required" : "name"} in names:`,
          "        value = values.get(name)",
          ...(features.mixed
            ? ["        if value is not None:", `            headers[name] = ${text}`, "        elif required:", '            raise ValueError(f"The reply lacks the header {name}.")']
            : features.required
              ? ["        if value is None:", '            raise ValueError(f"The reply lacks the header {name}.")', `        headers[name] = ${text}`]
              : ["        if value is not None:", `            headers[name] = ${text}`]),
        ]
      : []),
    features.bodiless ? `    body = b"" if content_type is None else ${encoded(spec, "content_type", "reply.body")}` : `    body = ${encoded(spec, "content_type", "reply.body")}`,
    "    return status, headers, body",
  ];
}

/**
 * The blocks of the validator module of `platform` after `check` and `reasons`: the reply classes, the reading of the
 * request into the input object, and `validate`. The modules they call go into `imports`.
 */
export function requestBlocks(spec: Spec, platform: Platform, imports: Imports): string[][] {
  const reading = platform === "aws-lambda" ? lambdaRequest(spec) : platform === "azure-functions" ? azureRequest(spec) : googleRequest(spec);
  const argument = REQUEST_PARAMETER[platform].split(":")[0] as string;
  const blocks = [
    ...(hasReplies(spec) ? [replyClassLines(spec)] : []),
    ...reading,
    [
      `def validate(${REQUEST_PARAMETER[platform]}) -> Input:`,
      `    """Return the input that \`\`${argument}\`\` carries as \`\`Input\`\`; raise \`\`ValidationError\`\` when the spec rejects it."""`,
      `    return check(_input(${argument}))`,
    ],
  ];
  importsOf(blocks.flat(), imports);
  return blocks;
}

/** The entry file of each platform, as the official samples name it. */
export const ENTRY_FILES: { [platform in Platform]: string } = { "aws-lambda": "lambda_function.py", "azure-functions": "function_app.py", "google-cloud-functions": "main.py" };

/** The entry file of `platform`. */
export function entryFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  return [new CodeWriter().block(entryModule(spec, platform).lines).file(`${spec.endpoint}/${ENTRY_FILES[platform]}`)];
}

/** The words of a docstring that name the status `status` of a response. */
const statusWords = (status: number | "default"): string => (status === "default" ? "the status that it gives" : `status ${status}`);

/** The service file: a function for each response that the entry file leaves to the developer, each raising NotImplementedError. */
export function serviceFiles(spec: Spec): GeneratedFile[] {
  const replies = hasReplies(spec);
  const models = responseModelNames(spec);
  const service = serviceNames(spec);
  const classes = replyClasses(spec);
  const replyOf = (target: string): string => (classes.find((reply) => reply.target === target) as Reply).cls;
  const outputs = classes.filter((reply) => !reply.target.startsWith("rule:"));
  const what = replies ? "reply" : "body";
  const imported = new Set<string>(["Input"]);
  const typeOf = (target: string, model: string): string => {
    const name = replies ? replyOf(target) : model;
    imported.add(name);
    return name;
  };
  const fn = (name: string, signature: string, returned: string, doc: string, todo: boolean): string[] => [
    "",
    "",
    `def ${name}(${signature}) -> ${returned}:`,
    `    """${doc}"""`,
    ...(todo ? ["    # TODO: write the processing of the endpoint here."] : []),
    `    raise NotImplementedError(${quote(name)})`,
  ];
  const handled = replies ? outputs.map(({ target }) => typeOf(target, "")).join(" | ") : typeOf("accepted", "Accepted");
  const functions = [
    ...fn(
      "handle",
      "input: Input",
      handled,
      replies && outputs.length > 1
        ? `Return the reply for an input that the validator accepted: an ${replyOf("accepted")} for ${statusWords(spec.output.accepted.status)}, or the reply of another response.`
        : `Return the ${what} of ${statusWords(spec.output.accepted.status)} for an input that the validator accepted.`,
      true,
    ),
    ...(service.rejected
      ? fn("rejected", "reasons: list[str]", typeOf("rejected", "Rejected"), `Return the ${what} of ${statusWords(spec.output.rejected.status)} for an input that the validator rejected for \`\`reasons\`\`.`, false)
      : []),
    ...responseRules(spec).flatMap((rule) => {
      const name = service.rules.get(rule.id);
      if (name === undefined) return [];
      const target = `rule:${rule.id}`;
      return fn(name, "reasons: list[str]", typeOf(target, models.get(target) as string), `Return the ${what} of ${statusWords((rule.response as OutputDef).status)} for an input that breaks the rule ${quote(rule.id)}; \`\`reasons\`\` lists the broken rules.`, false);
    }),
  ];
  const lines = [
    `# Written once by apitool for ${spec.endpoint}. This file is yours to edit: apitool leaves an existing file as it is.`,
    `"""The processing of ${spec.endpoint}, which the entry file calls once the validator has decided the input."""`,
    "",
    `from validator import ${[...imported].sort().join(", ")}`,
    ...functions,
  ];
  return [new CodeWriter().block(lines).file(`${spec.endpoint}/service.py`)];
}

/** The model class of each response whose schema is an object and accepts its sample in the request case file text `requests`, as the validator module names it. */
export function modelEntries(spec: Spec, requests: string): Array<[string, string]> {
  // aislop-ignore-next-line ai-slop/double-type-assertion -- a JSON parse result has no static type; the case file is written by this tool
  return modelEntriesOf(spec, fromText(requests) as unknown as CaseFile);
}

/** The tests of the entry file of `platform`, and the request case file that `requests` holds. */
export function entryTestFiles(spec: Spec, platform: Platform, requests: string): GeneratedFile[] {
  const flavor = platform === "aws-lambda" ? lambdaFlavor(spec) : platform === "azure-functions" ? azureFlavor(spec) : googleFlavor(spec);
  const test = new CodeWriter().block(testModule(spec, flavor, requests)).file(`${spec.endpoint}/test_${ENTRY_FILES[platform]}`);
  return [test, { path: `${spec.endpoint}/${spec.endpoint}.requests.json`, content: requests }];
}
