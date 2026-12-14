import { hasReplies, type Location, type Platform, type Spec } from "../core/schema.js";
import { CodeWriter, type GeneratedFile } from "./code.js";
import { key, quote } from "./typescript.js";
import { handlerFile } from "./typescript-handler-file.js";
import { lambdaTestFile } from "./typescript-lambda-tests.js";
import { azureTestFile } from "./typescript-azure-tests.js";
import { googleTestFile } from "./typescript-google-tests.js";
import { markRejects } from "./typescript-handler-tests.js";

export const platformFile =(spec: Spec, platform: Platform, extension: string): string => `${spec.endpoint}.${platform}${extension}`;

/** The type of what the functions `send` and `reply` of `platform` return. */
export const resultType = (platform: Platform): string => ({ "aws-lambda": "APIGatewayProxyResult", "azure-functions": "HttpResponseInit", "google-cloud-functions": "Written" })[platform];

/** `lines` of a function `parseBody` of bytes, taking the `Buffer` of the Functions Framework where `google` is set. */
export const bytesParameter = (lines: string[], google: boolean): string[] => (google ? lines.map((line) => line.replace("(bytes: ArrayBuffer)", "(bytes: Uint8Array)")) : lines);

export const importPath = (spec: Spec, platform: Platform): string => `./${spec.endpoint}.${platform}.js`;

export const itemsOf = (spec: Spec, location: Location): Spec["items"] => spec.items.filter((item) => item.location === location);

export const tableName = (location: Location): string => `${location}Items`;

/** The handler of `platform` for the validator of `spec`. */
export function handlerFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  return [handlerFile(spec, platform)];
}

/** The lower camel case name of the endpoint, which names its function on Azure Functions and Google Cloud Run functions: `orders.update` gives `ordersUpdate`. */
const functionName = (spec: Spec): string => spec.endpoint.split(".").map((part, index) => (index === 0 ? part : `${part.charAt(0).toUpperCase()}${part.slice(1)}`)).join("");

/** `status` as the doc comment of a callback writes it. */
const statusText = (status: number | "default"): string => (status === "default" ? "the status that the reply gives" : `status ${status}`);

/**
 * The starter file of `platform`: the entry point that the developer owns, with one callback for each response of the handler module.
 * The handler module is imported under the fixed name `generated`, which no endpoint name can take from it.
 */
export function starterFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  const w = new CodeWriter();
  const replies = hasReplies(spec);
  const lambda = platform === "aws-lambda";
  const google = platform === "google-cloud-functions";
  const params = lambda ? "request: generated.LambdaEvent, context: Context" : google ? "request: functions.Request" : "request: HttpRequest, context: InvocationContext";
  const { accepted, rejected, others } = spec.output;
  const rules = spec.rules.flatMap((rule) => (rule.response ? [{ id: rule.id, response: rule.response }] : []));
  const types = replies
    ? { accepted: "generated.Reply", rejected: 'generated.Replies["rejected"]', rule: (id: string) => `generated.RuleReplies[${quote(id)}]` }
    : { accepted: "Accepted", rejected: "Rejected", rule: (id: string) => `RuleResponses[${quote(id)}]` };
  const what = replies ? "reply" : "body";
  const choices = [{ name: "accepted", status: accepted.status }, { name: "rejected", status: rejected.status }, ...others.map((other) => ({ name: other.name, status: other.status }))];
  const acceptedDoc = replies
    ? `Returns the reply for an input that the validator accepted: ${choices.map((choice) => `${choice.name} with ${statusText(choice.status)}`).join(", ")}.`
    : `Returns the body of ${statusText(accepted.status)} for an input that the validator accepted.`;
  const callback = (pad: string, doc: string, head: string, returned: string, name: string, todo = false): void => {
    w.line(`${pad}/** ${doc} */`);
    w.line(`${pad}${head}: ${returned} | Promise<${returned}> {`);
    if (todo) w.line(`${pad}  // TODO: write the processing of the endpoint here.`);
    w.line(`${pad}  throw new Error(${quote(`Not implemented: ${name}`)});`);
    w.line(`${pad}},`);
  };

  w.line(`// Written once by apitool for ${spec.endpoint}. This file is yours to edit: apitool leaves an existing file as it is.`);
  if (lambda) w.line('import type { Context } from "aws-lambda";');
  if (google) w.line('import * as functions from "@google-cloud/functions-framework";');
  if (!lambda && !google) w.line('import { app, type HttpRequest, type InvocationContext } from "@azure/functions";');
  w.line(`import * as generated from ${quote(importPath(spec, platform))};`);
  const imported = replies ? ["Input"] : ["Accepted", "Input", "Rejected", ...(rules.length > 0 ? ["RuleResponses"] : [])];
  w.line(`import type { ${imported.join(", ")} } from ${quote(`./${spec.endpoint}.validator.js`)};`);
  w.line();
  const [open, close, pad] = lambda
    ? ["export const handler = generated.handler({", "});", "  "]
    : google
      ? [`functions.http(${quote(functionName(spec))}, generated.handler({`, "}));", "  "]
      : [`app.http(${quote(functionName(spec))}, {`, "});", "    "];
  w.line(open);
  if (!lambda && !google) w.line("  ...generated.options({");
  callback(pad, acceptedDoc, `accepted(input: Input, ${params})`, types.accepted, "accepted", true);
  callback(pad, `Returns the ${what} of ${statusText(rejected.status)} for an input that the validator rejected.`, `rejected(${params})`, types.rejected, "rejected");
  if (rules.length > 0) {
    w.line(`${pad}rules: {`);
    for (const { id, response } of rules) {
      callback(`${pad}  `, `Returns the ${what} of ${statusText(response.status)} for an input that breaks the rule ${id}.`, `${key(id)}(${params})`, types.rule(id), id);
    }
    w.line(`${pad}},`);
  }
  if (!lambda && !google) w.line("  }),");
  w.line(close);
  return [w.file(platformFile(spec, platform, ".handler.ts"))];
}

/** The tests of the handler of `platform`, and the request case file that `requests` holds. */
export function handlerTestFiles(spec: Spec, platform: Platform, requests: string): GeneratedFile[] {
  const cases = (JSON.parse(requests) as { cases: Array<{ response: string }> }).cases;
  const hasAccepted = cases.some((testCase) => testCase.response === "accepted");
  const tests = {
    "aws-lambda": () => lambdaTestFile(spec, hasAccepted, markRejects(spec, requests)),
    "azure-functions": () => azureTestFile(spec, hasAccepted),
    "google-cloud-functions": () => googleTestFile(spec, hasAccepted),
  };
  return [tests[platform](), { path: `${spec.endpoint}.requests.json`, content: requests }];
}
