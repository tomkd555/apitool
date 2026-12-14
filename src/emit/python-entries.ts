import { BINARY_TYPE, hasReplies, headerTypeOf, type OutputDef, type Platform, snakeName, type Spec } from "../core/schema.js";
import { featuresOf } from "./code.js";
import { encoded, encodeLines, filledProperty, hasBinaryResponse, hasMedia, join, planLines, type Reply, replyClasses, responseRules, sendLines, serviceNames, TITLE, writesJson } from "./python-handler.js";
import { importsOf, routeOf } from "./python-requests.js";
import { header, Imports, Names, quote } from "./python.js";

/** The Python keywords, which no function can take as its name. */
const KEYWORDS = "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(" ");

/** The entry file of `platform`: the function that the platform loads. It validates the request and answers with what the service file returns. */
export function entryModule(spec: Spec, platform: Platform): { lines: string[]; name: string } {
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const typed = !replies && features.typed;
  const service = serviceNames(spec);
  const filled = filledProperty(spec);
  const classes = replyClasses(spec);
  const replyOf = (target: string): string => (classes.find((reply) => reply.target === target) as Reply).cls;
  const statusOf = (def: OutputDef): string => (typed ? `${def.status}, ${quote(headerTypeOf(def))}` : String(def.status));

  const blocks: string[][] = [];
  if (replies) blocks.push(planLines(spec));
  if (encodeLines(spec).length > 0) blocks.push(encodeLines(spec));
  if (replies) blocks.push(sendLines(spec));
  const answer = (value: string, def: OutputDef): string => (replies ? value : `${statusOf(def)}, ${value}`);
  const rules = responseRules(spec).flatMap((rule) => {
    const name = service.rules.get(rule.id);
    const value = name === undefined ? `${replyOf(`rule:${rule.id}`)}()` : `service.${name}(found)`;
    return [`        if found[0] == ${quote(`rule:${rule.id}`)}:`, `            return ${answer(value, rule.response as OutputDef)}`];
  });
  const rejectedValue = service.rejected ? "service.rejected(found)" : filled === undefined ? `${replyOf("rejected")}()` : replies ? `${replyOf("rejected")}(body={${quote(filled)}: found})` : `{${quote(filled)}: found}`;
  blocks.push([
    `def _refused(found: list[str]) -> ${replies ? "Any" : typed ? "tuple[int, str, Any]" : "tuple[int, Any]"}:`,
    `    """Return the ${replies ? "reply that answers" : typed ? "status, the content type and the body value that answer" : "status and the body value that answer"} an input with the reasons \`\`found\`\`."""`,
    ...(rules.length > 0 ? ["    # Every item meets its schema when each reason is a broken rule; the first one in the order of the rules answers.", '    if all(reason.startswith("rule:") for reason in found):', ...rules] : []),
    `    return ${answer(rejectedValue, spec.output.rejected)}`,
  ]);
  if (platform === "google-cloud-functions" && replies && features.bodiless) {
    blocks.push(["class _Response(flask.Response):", '    """A response that has no content type unless its headers give one."""', "", "    default_mimetype: str | None = None"]);
  }
  blocks.push(responseLines(spec, platform));

  const imports = new Imports();
  if (platform === "azure-functions") imports.module("third", "azure.functions as func");
  if (platform === "google-cloud-functions") imports.module("third", "flask").module("third", "functions_framework");
  imports.from("third", "pydantic", "ValidationError");
  if (writesJson(spec)) imports.from("third", "pydantic_core", "to_json");
  imports.module("local", "service");
  imports.from("local", "validator", "reasons", "validate");
  const built = blocks.flat().join("\n");
  for (const { cls } of classes) if (new RegExp(`\\b${cls}\\b`).test(built)) imports.from("local", "validator", cls);
  importsOf(blocks.flat(), imports);
  if (/\bAny\b/.test(built)) imports.from("std", "typing", "Any");

  const names = new Names();
  for (const name of [...KEYWORDS, ...imports.names(), "app", "_response", "_refused", "_send", "_encode", "_Response", "PLANS"]) names.take(name);
  const name = platform === "aws-lambda" ? "lambda_handler" : names.take(snakeName(spec.endpoint));
  const accepted = replies ? "service.handle(input)" : `${statusOf(spec.output.accepted)}, service.handle(input)`;
  const call = (value: string): string => (replies ? `_response(${value})` : `_response(*${value})`);
  const flow = (request: string): string[] => [
    "    try:",
    `        input = validate(${request})`,
    "    except ValidationError as error:",
    `        return ${call("_refused(reasons(error))")}`,
    `    return _response(${accepted})`,
  ];
  const handler =
    platform === "aws-lambda"
      ? ["def lambda_handler(event, context):", ...flow("event")]
      : platform === "azure-functions"
        ? [`@app.route(route=${quote(routeOf(spec))}, methods=[${quote(spec.method)}])`, `def ${name}(req: func.HttpRequest) -> func.HttpResponse:`, ...flow("req")]
        : ["@functions_framework.http", `def ${name}(request: flask.Request) -> flask.Response:`, ...flow("request")];
  const lines = [
    header(spec, platform),
    `"""The ${TITLE[platform]} function of ${spec.endpoint}. Generated by apitool; edit service.py."""`,
    "",
    ...imports.lines(),
    ...(platform === "azure-functions" ? ["", "app = func.FunctionApp()"] : []),
    "",
    "",
    ...join([...blocks, handler]),
  ];
  return { lines, name };
}

/** The function `_response`, which writes the response of the platform. */
function responseLines(spec: Spec, platform: Platform): string[] {
  const replies = hasReplies(spec);
  const typed = !replies && featuresOf(spec).typed;
  const binary = hasBinaryResponse(spec);
  const octet = quote(BINARY_TYPE);
  if (replies) {
    const head = ["def _response(reply: Any) -> " + { "aws-lambda": "dict[str, Any]", "azure-functions": "func.HttpResponse", "google-cloud-functions": "flask.Response" }[platform] + ":", '    """Return the response that writes ``reply``."""', "    status, headers, body = _send(reply)"];
    if (platform === "aws-lambda") {
      return [
        ...head,
        ...(binary ? [`    if headers.get("content-type") == ${octet}:`, '        return {"statusCode": status, "headers": headers, "body": base64.b64encode(body).decode(), "isBase64Encoded": True}'] : []),
        '    return {"statusCode": status, "headers": headers, "body": body.decode()}',
      ];
    }
    if (platform === "azure-functions") return [...head, "    return func.HttpResponse(body, status_code=status, headers=headers)"];
    // A response without a body has no content type, which flask.Response would set to text/html.
    return [...head, `    return ${featuresOf(spec).bodiless ? "_Response" : "flask.Response"}(body, status=status, headers=headers)`];
  }
  const parameters = typed ? "status: int, content_type: str, value: Any" : "status: int, value: Any";
  const type = typed ? "content_type" : '"application/json"';
  const doc = `    """Return the response of the status \`\`status\`\` with the body \`\`value\`\`${typed ? " of ``content_type``" : " as JSON"}."""`;
  const bytes = typed ? encoded(spec, "content_type", "value") : "to_json(value, exclude_none=True)";
  if (platform === "aws-lambda") {
    return [
      `def _response(${parameters}) -> dict[str, Any]:`,
      doc,
      ...(typed && hasMedia(spec)
        ? [
            `    body = ${bytes}`,
            ...(binary ? [`    if content_type == ${octet}:`, '        return {"statusCode": status, "headers": {"content-type": content_type}, "body": base64.b64encode(body).decode(), "isBase64Encoded": True}'] : []),
            '    return {"statusCode": status, "headers": {"content-type": content_type}, "body": body.decode()}',
          ]
        : [`    return {"statusCode": status, "headers": {"content-type": ${type}}, "body": ${bytes}.decode()}`]),
    ];
  }
  if (platform === "azure-functions") {
    return [
      `def _response(${parameters}) -> func.HttpResponse:`,
      doc,
      typed ? `    return func.HttpResponse(${bytes}, status_code=status, headers={"content-type": content_type})` : `    return func.HttpResponse(${bytes}, status_code=status, mimetype="application/json", headers={"content-type": "application/json"})`,
    ];
  }
  return [`def _response(${parameters}) -> flask.Response:`, doc, `    return flask.Response(${bytes}, status=status, headers={"content-type": ${type}})`];
}
