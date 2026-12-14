import { BINARY_TYPE, bodyForm, className, hasReplies, headerTypeOf, type Item, type Location, MULTIPART_TYPE, type ObjectSchema, type Platform, type ResponseDef, responsesOf, type Schema, type Spec, targetParts } from "../core/schema.js";
import { CodeWriter, type Features, featuresOf, type GeneratedFile, replyHolds } from "./code.js";
import { Names, PACKAGE, PACKAGE_PATH, quote, replyNames, responseRecords, upperCamel } from "./java.js";
import { azureRequest, lambdaRequest, type RequestCode } from "./java-requests.js";
import { azureEntry, googleEntry, lambdaEntry } from "./java-entries.js";
import { lambdaTestFile } from "./java-lambda-test.js";
import { azureTestFile } from "./java-azure-test.js";
import { googleRequest } from "./java-google-request.js";
import { googleTestFile } from "./java-google-test.js";

/** A response of the spec as a reply type of the validator. */
export interface Reply {
  /** The target name of the response: `accepted`, `rejected`, `rule:<id>` or the name of another response. */
  target: string;
  /** The type that holds the reply, such as `OrdersUpdateValidator.AcceptedReply`. */
  record: string;
  def: ResponseDef;
  status: number | "default";
  /** The type of the body in the validator, such as `OrdersUpdateValidator.Accepted`; absent for a response without a body. */
  body?: string;
}

export interface Model {
  /** The class of the validator, such as `OrdersUpdateValidator`. */
  validator: string;
  /** The entry class, such as `OrdersUpdateHandler`. */
  owner: string;
  /** The service class, such as `OrdersUpdateService`. */
  service: string;
  /** The type that the body of an Azure Functions request is read as: `String`, or `byte[]` for a multipart body and a body of bytes. */
  wire: string;
  /**
   * The rules with a response. `method` is the method of the service that gives the response, absent where the response
   * has neither a schema nor headers and the entry class answers with an empty body. `reply` is the reply of the rule
   * where the service returns replies.
   */
  rules: Array<{ id: string; record: string; method?: string; status: number; def: ResponseDef; reply: Reply }>;
  /** The reply of `rejected`. */
  rejected: Reply;
  /** Where the service returns replies: the responses a `Reply` holds. */
  replies: Reply[];
  /** The interface that the replies implement, such as `OrdersUpdateValidator.Reply`. */
  replyType: string;
  /** The property of the rejected body that the entry class fills with the reasons: the one property of an object, an array of strings. */
  filled?: string;
  /** Whether the service gives the rejected response: it has headers, or a schema that the entry class cannot fill. */
  rejecting: boolean;
}

/** Whether the body of the request is a multipart body. */
export const hasMultipart = (spec: Spec): boolean => spec.locations.includes("body") && spec.requestContentType === MULTIPART_TYPE;
/** Whether the body of the request is a body of bytes. */
export const isBinaryBody = (spec: Spec): boolean => spec.locations.includes("body") && spec.requestContentType === BINARY_TYPE;
/** Whether the body of the request is bytes: a multipart body or a body of bytes. */
export const hasBytesBody = (spec: Spec): boolean => hasMultipart(spec) || isBinaryBody(spec);

/** Which forms the bodies of the responses take. */
export function bodyForms(spec: Spec): { json: boolean; text: boolean; binary: boolean } {
  const forms = responsesOf(spec).flatMap(({ def }) => (def.schema ? [bodyForm(def)] : []));
  return { json: forms.includes("json"), text: forms.includes("text"), binary: forms.includes("binary") };
}

/** The Java type that the service returns for a response of `def`, whose record in the validator is `record`. */
export const bodyType = (validator: string, def: ResponseDef, record: string): string => (bodyForm(def) === "binary" ? "byte[]" : `${validator}.${record}`);

/** The expression of the body that the entry class writes, from the expression `value` of what the service returned: the text of a text response, else the value as it is. */
const writtenBody = (def: ResponseDef, value: string): string => (bodyForm(def) === "text" ? `${value}.value()` : value);

/** The name of the property of the `rejected` body that the entry class fills with the reasons: the one property of an object, an array of strings. */
function filledProperty(spec: Spec): string | undefined {
  const { schema } = spec.output.rejected;
  if (schema?.type !== "object" || schema.properties.length !== 1) return undefined;
  const [property] = schema.properties as [{ name: string; schema: Schema }];
  return property.schema.type === "array" && property.schema.items.type === "string" ? property.name : undefined;
}

/** The class name part of each platform in the name of the entry class. */
const ENTRY_CLASSES: Record<Platform, string> = { "aws-lambda": "Handler", "azure-functions": "Function", "google-cloud-functions": "Function" };

export function names(spec: Spec, platform?: Platform): Model {
  const validator = `${className(spec.endpoint)}Validator`;
  const records = new Map(responseRecords(spec).map((entry) => [entry.target, entry]));
  const replyNamed = replyNames(spec);
  const reply = (target: string, def: ResponseDef, status: number | "default"): Reply => {
    const type = target === "accepted" ? "Accepted" : target === "rejected" ? "Rejected" : (records.get(target) as { record: string }).record;
    const body = def.schema ? bodyType(validator, def, type) : undefined;
    return { target, record: `${validator}.${replyNamed.get(target) ?? ""}`, def, status, ...(body ? { body } : {}) };
  };
  const { accepted, rejected, others } = spec.output;
  const replies = [reply("accepted", accepted, accepted.status), reply("rejected", rejected, rejected.status), ...others.map((other) => reply(other.name, other, other.status))];
  // The service methods of the rules take the names after `handle` and `rejected`, each `rule` and the id in upper camel case.
  const methods = new Names(["handle", "rejected"]);
  const rules = spec.rules.flatMap((rule) => {
    if (!rule.response) return [];
    const record = records.get(`rule:${rule.id}`)?.record ?? "";
    const served = rule.response.schema !== undefined || rule.response.headers !== undefined;
    return [{ id: rule.id, record, ...(served ? { method: methods.take(`rule${upperCamel(rule.id)}`) } : {}), status: rule.response.status, def: rule.response, reply: reply(`rule:${rule.id}`, rule.response, rule.response.status) }];
  });
  const filled = filledProperty(spec);
  return {
    validator,
    owner: `${className(spec.endpoint)}${platform === undefined ? "" : ENTRY_CLASSES[platform]}`,
    service: `${className(spec.endpoint)}Service`,
    wire: hasBytesBody(spec) ? "byte[]" : "String",
    rules,
    rejected: replies[1] as Reply,
    replies,
    replyType: `${validator}.${replyNamed.get("") ?? ""}`,
    ...(filled === undefined ? {} : { filled }),
    rejecting: rejected.headers !== undefined || (rejected.schema !== undefined && filled === undefined),
  };
}

/** The components of the record of a reply, in order: the status the reply gives, the body and the header values. */
function replyComponents(reply: Reply): string[] {
  return [...(reply.status === "default" ? ["int status"] : []), ...(reply.body ? [`${reply.body} body`] : []), ...(reply.def.headers ? ["Map<String, Object> headers"] : [])];
}

/** The simple name of a type of the validator: `OrdersUpdateValidator.AcceptedReply` gives `AcceptedReply`. */
const simple = (type: string): string => type.slice(type.lastIndexOf(".") + 1);

/** The reply types of the validator: the sealed interface of the replies with a record per response, and a record per rule with a response. */
function replyTypes(model: Model): string[] {
  const lines: string[] = [];
  const record = (reply: Reply, doc: string, implement: boolean): void => {
    lines.push("", `    /** ${doc} */`, `    public record ${simple(reply.record)}(${replyComponents(reply).join(", ")})${implement ? ` implements ${simple(model.replyType)}` : ""} {}`);
  };
  lines.push("    /** What the service returns for an accepted input: the reply of one response of the spec. */", `    public sealed interface ${simple(model.replyType)} {}`);
  for (const reply of model.replies) record(reply, `The reply of the response {@code ${reply.target}}${replyHolds(reply.status, Boolean(reply.body), reply.def.headers !== undefined)}.`, true);
  for (const { reply } of model.rules) record(reply, `The reply of the response of the rule {@code ${targetParts(reply.target).name}}${replyHolds(reply.status, Boolean(reply.body), reply.def.headers !== undefined)}.`, false);
  return lines;
}

/** The expression of the header names of a response, each with whether the reply must give it. */
function headerNames(def: ResponseDef): string {
  const entries = (def.headers ?? []).map((entry) => `Map.entry(${quote(entry.name)}, ${entry.required})`);
  return entries.length === 0 ? "Map.of()" : `Map.ofEntries(${entries.join(", ")})`;
}

/** The expression that builds the plan of the reply held by the variable `value`. */
function planOf(reply: Reply, features: Features, value: string): string {
  const args = [reply.status === "default" ? `${value}.status()` : String(reply.status), reply.def.schema ? quote(headerTypeOf(reply.def)) : "null", reply.body ? writtenBody(reply.def, `${value}.body()`) : "null"];
  if (features.headers) args.push(reply.def.headers ? `${value}.headers()` : "null", headerNames(reply.def));
  return `new Plan(${args.join(", ")})`;
}

/** The expression that builds the plan of a body that the service returns for the response `def` of `status`, where the service returns bodies. */
function bodyPlan(spec: Spec, def: ResponseDef & { status: number }, value: string): string {
  return `new Plan(${def.status}${featuresOf(spec).typed ? `, ${quote(headerTypeOf(def))}` : ""}, ${writtenBody(def, value)})`;
}

/** The expression of the rejected body that the entry class fills with the list `reasons`. */
export function filledBody(spec: Spec, model: Model, reasons: string): string {
  const schema = spec.output.rejected.schema as ObjectSchema;
  // A record of an object with other properties holds them in a map after the declared properties.
  const rest = schema.patternProperties !== undefined || typeof schema.additionalProperties === "object" ? ", Map.of()" : "";
  return `new ${model.validator}.Rejected(${reasons}${rest})`;
}

/**
 * The members of the entry class that turn what the service returns into what the function writes: the record `Plan`,
 * `refused` for a rejected input, and where the service returns replies the methods that turn a reply into a plan.
 */
export function planMembers(spec: Spec, model: Model): string[] {
  const features = featuresOf(spec);
  const replies = hasReplies(spec);
  const lines: string[] = [];
  if (replies) {
    const fields = ["int status", "String type", "Object body", ...(features.headers ? ["Map<String, Object> values", "Map<String, Boolean> headers"] : [])];
    lines.push(
      `    /** What the function writes for a reply: the status, the content type of the body (null for none), the body${features.headers ? " and the header values with the header names of the response" : ""}. */`,
      `    private record Plan(${fields.join(", ")}) {}`,
      "",
      `    private static Plan plan(${model.replyType} reply) {`,
      "        return switch (reply) {",
      ...model.replies.map((reply) => `            case ${reply.record} value -> ${planOf(reply, features, "value")};`),
      "        };",
      "    }",
    );
    for (const { reply } of model.rules) lines.push("", `    private static Plan plan(${reply.record} value) {`, `        return ${planOf(reply, features, "value")};`, "    }");
  } else {
    lines.push(
      `    /** What the function writes: the status${features.typed ? ", the content type" : ""} and the body. */`,
      `    private record Plan(int status, ${features.typed ? "String type, " : ""}Object body) {}`,
    );
  }
  const filled = model.filled === undefined ? "" : filledBody(spec, model, "reasons");
  const rejected = model.rejecting ? "service.rejected(reasons)" : model.filled === undefined ? `new ${model.rejected.record}()` : replies ? `new ${model.rejected.record}(${filled})` : filled;
  const answer = (def: ResponseDef & { status: number }, value: string): string => (replies ? `plan(${value})` : bodyPlan(spec, def, value));
  const ruleLines = model.rules.flatMap((rule) => {
    const value = rule.method === undefined ? `new ${rule.reply.record}()` : `service.${rule.method}(reasons)`;
    return [`            if (reasons.get(0).equals(${quote(`rule:${rule.id}`)})) {`, `                return ${answer(rule.def as ResponseDef & { status: number }, value)};`, "            }"];
  });
  lines.push(
    "",
    "    /** The plan of the response to an input that the validator rejected for {@code reasons}. */",
    "    private Plan refused(List<String> reasons) {",
    ...(ruleLines.length > 0
      ? ["        // Every item meets its schema when each reason is a broken rule; the first one in the order of the rules answers.", '        if (reasons.stream().allMatch(reason -> reason.startsWith("rule:"))) {', ...ruleLines, "        }"]
      : []),
    `        return ${answer(spec.output.rejected, rejected)};`,
    "    }",
  );
  if (features.given) {
    lines.push(
      "",
      "    /** Throws when the status of the plan is outside 100 to 599. */",
      "    private static void checkStatus(Plan plan) {",
      "        if (plan.status() < 100 || plan.status() > 599) {",
      '            throw new IllegalArgumentException("The reply has the status " + plan.status() + ". Give an integer from 100 to 599.");',
      "        }",
      "    }",
    );
  }
  if (features.headers) {
    lines.push(
      "",
      "    /** The header values of the plan as text. Throws when the reply lacks a required header. */",
      "    private static Map<String, String> headerTexts(Plan plan) {",
      "        Map<String, String> texts = new LinkedHashMap<>();",
      "        for (Map.Entry<String, Boolean> header : plan.headers().entrySet()) {",
      "            Object value = plan.values() == null ? null : plan.values().get(header.getKey());",
      "            if (value != null) {",
      `                texts.put(header.getKey(), ${features.nonText ? "value instanceof String text ? text : MAPPER.writeValueAsString(value)" : "String.valueOf(value)"});`,
      "            } else if (header.getValue()) {",
      '                throw new IllegalArgumentException("The reply lacks the header " + header.getKey() + ".");',
      "            }",
      "        }",
      "        return texts;",
      "    }",
    );
  }
  return lines;
}

/** The expression of the plan of an accepted input, whose `Input` the variable `input` holds. */
export function acceptedPlan(spec: Spec): string {
  return hasReplies(spec) ? "plan(service.handle(input))" : bodyPlan(spec, spec.output.accepted, "service.handle(input)");
}

export const itemsOf = (spec: Spec, location: Location): Item[] => spec.items.filter((item) => item.location === location);
export const isLiteral = (item: Item): boolean => item.schema.type === "string";
export const outside = (spec: Spec): Item[] => spec.items.filter((item) => item.location !== "body");

export function sortedImports(w: CodeWriter, imports: Iterable<string>): void {
  for (const name of [...imports].sort()) w.line(`import ${name};`);
  w.line();
}

/** The route of the function: the path of the spec without its leading slash. */
export const routeOf = (spec: Spec): string => spec.path.replace(/^\//, "");

/** The service class: the processing of the endpoint, which the developer writes. Each method throws UnsupportedOperationException until then. */
export function serviceFiles(spec: Spec): GeneratedFile[] {
  const model = names(spec);
  const { validator, service } = model;
  const replies = hasReplies(spec);
  const noun = replies ? "reply" : "body";
  const statusOf = (status: number | "default"): string => (status === "default" ? "the status that the reply gives" : `status ${status}`);
  const method = (doc: string, type: string, name: string, parameter: string, todo: boolean): string[] => [
    "",
    `    /** ${doc} */`,
    `    public ${type} ${name}(${parameter}) {`,
    ...(todo ? ["        // TODO: write the processing of the endpoint here."] : []),
    `        throw new UnsupportedOperationException(${quote(name)});`,
    "    }",
  ];
  const choices = model.replies.map((reply) => `${reply.target} with ${statusOf(reply.status)}`);
  const acceptedDoc = replies
    ? `Returns the reply of the response for an input that the validator accepted: ${choices.length === 1 ? choices[0] : `${choices.slice(0, -1).join(", ")} or ${choices[choices.length - 1]}`}.`
    : `Returns the body of status ${spec.output.accepted.status} for an input that the validator accepted.`;
  const ruled = model.rules.filter((rule) => rule.method !== undefined);
  const lines = [
    `// Written once by apitool for ${spec.endpoint}. This file is yours to edit: apitool leaves an existing file as it is.`,
    "package apitool.handlers;",
    "",
    `import ${PACKAGE}.${validator};`,
    ...(model.rejecting || ruled.length > 0 ? ["import java.util.List;"] : []),
    "",
    `/** The processing of ${spec.endpoint}, which the entry class calls once the validator has decided the input. */`,
    `public class ${service} {`,
    ...method(acceptedDoc, replies ? model.replyType : bodyType(validator, spec.output.accepted, "Accepted"), "handle", `${validator}.Input input`, true).slice(1),
    ...(model.rejecting
      ? method(
          `Returns the ${noun} of ${statusOf(spec.output.rejected.status)} for an input that the validator rejected for {@code reasons}.`,
          replies ? model.rejected.record : bodyType(validator, spec.output.rejected, "Rejected"),
          "rejected",
          "List<String> reasons",
          false,
        )
      : []),
    ...ruled.flatMap((rule) =>
      method(
        `Returns the ${noun} of ${statusOf(rule.status)} for an input that breaks the rule ${rule.id}; {@code reasons} lists the broken rules.`,
        replies ? rule.reply.record : bodyType(validator, rule.def, rule.record),
        rule.method as string,
        "List<String> reasons",
        false,
      ),
    ),
    "}",
  ];
  return [{ path: `main/java/apitool/handlers/${service}.java`, content: `${lines.join("\n")}\n` }];
}

/** What the validator of a platform run holds beside the records: `validate`, the reply types where the service returns replies, and the class that reads the request. */
export function requestCode(spec: Spec, platform: Platform): RequestCode {
  const code = platform === "aws-lambda" ? lambdaRequest(spec) : platform === "azure-functions" ? azureRequest(spec) : googleRequest(spec);
  if (!hasReplies(spec)) return code;
  return { ...code, imports: [...code.imports, ...(featuresOf(spec).headers ? ["java.util.Map"] : [])], members: [replyTypes(names(spec)), ...code.members] };
}

/** The entry class of `platform`: the class that the platform loads. */
export function entryFiles(spec: Spec, platform: Platform): GeneratedFile[] {
  return [platform === "aws-lambda" ? lambdaEntry(spec) : platform === "azure-functions" ? azureEntry(spec) : googleEntry(spec)];
}

/** The tests of the entry class of `platform`, and the request case file that `requests` holds. */
export function entryTestFiles(spec: Spec, platform: Platform, requests: string): GeneratedFile[] {
  const cases = (JSON.parse(requests) as { cases: Array<{ response: string; select?: string }> }).cases;
  const hasAccepted = cases.some((entry) => entry.response === "accepted");
  const answered = new Set(cases.map((entry) => entry.select ?? entry.response));
  const test = platform === "aws-lambda" ? lambdaTestFile(spec, hasAccepted, answered) : platform === "azure-functions" ? azureTestFile(spec, answered) : googleTestFile(spec, answered, requests);
  return [test, { path: `test/resources/${PACKAGE_PATH}/${spec.endpoint}.requests.json`, content: requests }];
}

/** The mapper of the validator of a platform run, which reads the request, and the imports it needs. */
export { MAPPER as REQUEST_MAPPER, MAPPER_IMPORTS } from "./java-mapper.js";
