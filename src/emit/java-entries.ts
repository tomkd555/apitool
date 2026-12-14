import { hasReplies, type Spec } from "../core/schema.js";
import { CodeWriter, featuresOf, type GeneratedFile } from "./code.js";
import { acceptedPlan, bodyForms, filledBody, hasBytesBody, itemsOf, type Model, names, planMembers, routeOf, sortedImports } from "./java-handler.js";
import { MAPPER, MAPPER_IMPORTS } from "./java-mapper.js";
import { bodyBytesMethod, bytesExpression } from "./java-google-request.js";
import { lambdaPutBody } from "./java-multipart.js";
import { header, lowerCamel, Names, PACKAGE, PACKAGE_PATH, quote } from "./java.js";

/** The imports that every entry class takes from the mapper that writes the responses. */
const ENTRY_IMPORTS = MAPPER_IMPORTS.filter((name) => !name.endsWith(".JsonNode") && !name.endsWith(".ObjectNode"));

/** The fields and the two constructors of an entry class: the platform calls the public one, and tests pass the service to the other. */
function serviceMembers(model: Model, platform: string): string[] {
  return [
    `    private final ${model.service} service;`,
    "",
    `    /** Creates the function with a new {@link ${model.service}}; ${platform} calls this constructor. */`,
    `    public ${model.owner}() {`,
    `        this(new ${model.service}());`,
    "    }",
    "",
    `    ${model.owner}(${model.service} service) {`,
    "        this.service = service;",
    "    }",
  ];
}

/** The imports of an entry class that the plan members need. */
function planImports(spec: Spec, model: Model): string[] {
  const features = featuresOf(spec);
  return [`apitool.handlers.${model.service}`, "java.util.List", ...(features.headers ? ["java.util.Map"] : []), ...(hasReplies(spec) && features.headers ? ["java.util.LinkedHashMap"] : []), ...(model.filled !== undefined && filledBody(spec, model, "").includes("Map.of()") ? ["java.util.Map"] : [])];
}

export function lambdaEntry(spec: Spec): GeneratedFile {
  const model = names(spec, "aws-lambda");
  const { validator, owner } = model;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  const imports = new Set([
    "com.amazonaws.services.lambda.runtime.Context",
    "com.amazonaws.services.lambda.runtime.RequestStreamHandler",
    "java.io.IOException",
    "java.io.InputStream",
    "java.io.OutputStream",
    "tools.jackson.databind.node.ObjectNode",
    ...ENTRY_IMPORTS,
    ...planImports(spec, model),
  ]);
  if (forms.binary) imports.add("java.util.Base64");

  const w = new CodeWriter();
  w.line(header(spec, "aws-lambda"));
  w.line(`package ${PACKAGE};`);
  w.line();
  sortedImports(w, imports);
  w.line("/**");
  w.line(` * The AWS Lambda function of ${spec.endpoint}. Set the handler of the function to {@code ${PACKAGE}.${owner}::handleRequest}.`);
  w.line(` * It reads the event of an API Gateway REST API, an API Gateway HTTP API or a function URL with {@link ${validator}#validate}`);
  w.line(` * and answers with what {@link ${model.service}} returns; write the processing of the endpoint there.`);
  w.line(" */");
  w.line(`public class ${owner} implements RequestStreamHandler {`);
  w.block(MAPPER);
  w.line();
  w.block(serviceMembers(model, "AWS Lambda"));
  w.line();
  w.line("    @Override");
  w.line("    public void handleRequest(InputStream inputStream, OutputStream outputStream, Context context) throws IOException {");
  w.line(`        ${validator}.Input input;`);
  w.line("        try {");
  w.line(`            input = ${validator}.validate(inputStream.readAllBytes());`);
  w.line(`        } catch (${validator}.InvalidInputException exception) {`);
  w.line("            write(refused(exception.reasons()), outputStream);");
  w.line("            return;");
  w.line("        }");
  w.line(`        write(${acceptedPlan(spec)}, outputStream);`);
  w.line("    }");
  w.line();
  w.block(planMembers(spec, model));
  w.line();
  w.line("    /** Writes the response of {@code plan} as API Gateway and function URLs read it. */");
  w.line("    private static void write(Plan plan, OutputStream output) throws IOException {");
  if (features.given) w.line("        checkStatus(plan);");
  w.line("        ObjectNode response = MAPPER.createObjectNode();");
  w.line('        response.put("statusCode", plan.status());');
  const putBody = written ? "putBody(response, plan.body());" : 'response.put("body", MAPPER.writeValueAsString(plan.body()));';
  if (replies) {
    w.line('        ObjectNode headers = response.putObject("headers");');
    if (features.bodiless) {
      w.line("        if (plan.type() != null) {");
      w.line('            headers.put("content-type", plan.type());');
      w.line(`            ${putBody}`);
      w.line("        } else {");
      w.line('            response.put("body", "");');
      w.line("        }");
    } else {
      w.line('        headers.put("content-type", plan.type());');
      w.line(`        ${putBody}`);
    }
    if (features.headers) {
      w.line("        for (Map.Entry<String, String> header : headerTexts(plan).entrySet()) {");
      w.line("            headers.put(header.getKey(), header.getValue());");
      w.line("        }");
    }
  } else {
    w.line(`        response.putObject("headers").put("content-type", ${features.typed ? "plan.type()" : '"application/json"'});`);
    w.line(`        ${putBody}`);
  }
  w.line("        output.write(MAPPER.writeValueAsBytes(response));");
  w.line("    }");
  if (written) {
    w.line();
    w.block(lambdaPutBody(forms));
  }
  w.line("}");
  return w.file(`main/java/${PACKAGE_PATH}/${owner}.java`);
}

export function azureEntry(spec: Spec): GeneratedFile {
  const model = names(spec, "azure-functions");
  const { validator, owner } = model;
  const bytes = hasBytesBody(spec);
  const request = `HttpRequestMessage<Optional<${model.wire}>> request`;
  const taken = new Names(["request", "context", "input", "path", "service", "exception"]);
  const bindings = itemsOf(spec, "path").map((item) => ({ item, variable: taken.take(lowerCamel(item.name)) }));
  const imports = new Set([
    "com.microsoft.azure.functions.ExecutionContext",
    "com.microsoft.azure.functions.HttpMethod",
    "com.microsoft.azure.functions.HttpRequestMessage",
    "com.microsoft.azure.functions.HttpResponseMessage",
    "com.microsoft.azure.functions.HttpStatusType",
    "com.microsoft.azure.functions.annotation.FunctionName",
    "com.microsoft.azure.functions.annotation.HttpTrigger",
    "java.util.Map",
    "java.util.Optional",
    ...ENTRY_IMPORTS,
    ...planImports(spec, model),
  ]);
  if (bindings.length > 0) for (const name of ["com.microsoft.azure.functions.annotation.BindingName", "java.util.HashMap"]) imports.add(name);

  const w = new CodeWriter();
  w.line(header(spec, "azure-functions"));
  w.line(`package ${PACKAGE};`);
  w.line();
  sortedImports(w, imports);
  w.line("/**");
  w.line(` * The Azure Functions function of ${spec.endpoint}. It reads the HTTP request with {@link ${validator}#validate} and answers`);
  w.line(` * with what {@link ${model.service}} returns; write the processing of the endpoint there.`);
  w.line(" */");
  w.line(`public class ${owner} {`);
  w.block(MAPPER);
  w.line();
  w.block(serviceMembers(model, "Azure Functions"));
  w.line();
  w.line(`    /** Answers a request of the route {@code ${routeOf(spec)}}. */`);
  w.line(`    @FunctionName(${quote(lowerCamel(spec.endpoint))})`);
  w.line("    public HttpResponseMessage run(");
  w.line(`            @HttpTrigger(name = "req", methods = {HttpMethod.${spec.method}}, route = ${quote(routeOf(spec))}${bytes ? ', dataType = "binary"' : ""}) ${request},`);
  for (const { item, variable } of bindings) w.line(`            @BindingName(${quote(item.name)}) String ${variable},`);
  w.line("            final ExecutionContext context) {");
  if (bindings.length > 0) {
    w.line("        Map<String, String> path = new HashMap<>();");
    for (const { item, variable } of bindings) w.line(`        path.put(${quote(item.name)}, ${variable});`);
  }
  w.line(`        ${validator}.Input input;`);
  w.line("        try {");
  w.line(`            input = ${validator}.validate(request, ${bindings.length > 0 ? "path" : "Map.of()"});`);
  w.line(`        } catch (${validator}.InvalidInputException exception) {`);
  w.line("            return respond(request, refused(exception.reasons()));");
  w.line("        }");
  w.line(`        return respond(request, ${acceptedPlan(spec)});`);
  w.line("    }");
  w.line();
  w.block(planMembers(spec, model));
  w.line();
  writeAzureRespond(w, spec, request);
  w.line("}");
  return w.file(`main/java/${PACKAGE_PATH}/${owner}.java`);
}

function writeAzureRespond(w: CodeWriter, spec: Spec, request: string): void {
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const forms = bodyForms(spec);
  const written = forms.text || forms.binary;
  w.line("    /** The response of {@code plan}. */");
  w.line(`    private static HttpResponseMessage respond(${request}, Plan plan) {`);
  if (features.given) w.line("        checkStatus(plan);");
  if (replies) {
    w.line("        HttpResponseMessage.Builder builder = request.createResponseBuilder(HttpStatusType.custom(plan.status()));");
    const planBody = written ? (forms.json ? "responseBody(plan.body())" : "plan.body()") : "MAPPER.writeValueAsString(plan.body())";
    if (features.bodiless) {
      w.line("        if (plan.type() != null) {");
      w.line(`            builder.header("content-type", plan.type()).body(${planBody});`);
      w.line("        }");
    } else {
      w.line(`        builder.header("content-type", plan.type()).body(${planBody});`);
    }
    if (features.headers) {
      w.line("        for (Map.Entry<String, String> header : headerTexts(plan).entrySet()) {");
      w.line("            builder.header(header.getKey(), header.getValue());");
      w.line("        }");
    }
    w.line("        return builder.build();");
  } else {
    w.line("        return request.createResponseBuilder(HttpStatusType.custom(plan.status()))");
    w.line(`            .header("content-type", ${features.typed ? "plan.type()" : '"application/json"'})`);
    w.line(`            .body(${written ? (forms.json ? "responseBody(plan.body())" : "plan.body()") : "MAPPER.writeValueAsString(plan.body())"})`);
    w.line("            .build();");
  }
  w.line("    }");
  if (written && forms.json) {
    w.line();
    w.block([
      "    /** The body of a response: bytes and text as they are, any other value as JSON text. */",
      "    private static Object responseBody(Object body) {",
      `        return ${[forms.binary ? "body instanceof byte[]" : "", forms.text ? "body instanceof String" : ""].filter((condition) => condition !== "").join(" || ")} ? body : MAPPER.writeValueAsString(body);`,
      "    }",
    ]);
  }
}

export function googleEntry(spec: Spec): GeneratedFile {
  const model = names(spec, "google-cloud-functions");
  const { validator, owner } = model;
  const replies = hasReplies(spec);
  const features = featuresOf(spec);
  const forms = bodyForms(spec);
  const imports = new Set([
    "com.google.cloud.functions.HttpFunction",
    "com.google.cloud.functions.HttpRequest",
    "com.google.cloud.functions.HttpResponse",
    "java.io.IOException",
    ...ENTRY_IMPORTS,
    ...planImports(spec, model),
  ]);
  if (forms.text) imports.add("java.nio.charset.StandardCharsets");

  const w = new CodeWriter();
  w.line(header(spec, "google-cloud-functions"));
  w.line(`package ${PACKAGE};`);
  w.line();
  sortedImports(w, imports);
  w.line("/**");
  w.line(` * The Google Cloud Run function of ${spec.endpoint}. Set the function target to {@code ${PACKAGE}.${owner}}.`);
  w.line(` * It reads the HTTP request with {@link ${validator}#validate} and answers with what {@link ${model.service}} returns;`);
  w.line(" * write the processing of the endpoint there.");
  w.line(" */");
  w.line(`public class ${owner} implements HttpFunction {`);
  w.block(MAPPER);
  w.line();
  w.block(serviceMembers(model, "the Functions Framework"));
  w.line();
  w.line("    @Override");
  w.line("    public void service(HttpRequest request, HttpResponse response) throws Exception {");
  w.line(`        ${validator}.Input input;`);
  w.line("        try {");
  w.line(`            input = ${validator}.validate(request);`);
  w.line(`        } catch (${validator}.InvalidInputException exception) {`);
  w.line("            write(refused(exception.reasons()), response);");
  w.line("            return;");
  w.line("        }");
  w.line(`        write(${acceptedPlan(spec)}, response);`);
  w.line("    }");
  w.line();
  w.block(planMembers(spec, model));
  w.line();
  w.line("    /** Writes the response of {@code plan}. */");
  w.line("    private static void write(Plan plan, HttpResponse response) throws IOException {");
  if (features.given) w.line("        checkStatus(plan);");
  w.line("        response.setStatusCode(plan.status());");
  if (replies) {
    // A written body commits the response, so every header goes out before it.
    if (features.headers) {
      w.line("        for (Map.Entry<String, String> header : headerTexts(plan).entrySet()) {");
      w.line("            response.appendHeader(header.getKey(), header.getValue());");
      w.line("        }");
    }
    const write = ['response.appendHeader("content-type", plan.type());', `response.getOutputStream().write(${bytesExpression(forms, "plan.body()")});`];
    if (features.bodiless) {
      w.line("        if (plan.type() != null) {");
      for (const line of write) w.line(`            ${line}`);
      w.line("        }");
    } else {
      for (const line of write) w.line(`        ${line}`);
    }
  } else {
    w.line(`        response.appendHeader("content-type", ${features.typed ? "plan.type()" : '"application/json"'});`);
    w.line(`        response.getOutputStream().write(${bytesExpression(forms, "plan.body()")});`);
  }
  w.line("    }");
  const bodyBytes = bodyBytesMethod(forms);
  if (bodyBytes.length > 0) {
    w.line();
    w.block(bodyBytes);
  }
  w.line("}");
  return w.file(`main/java/${PACKAGE_PATH}/${owner}.java`);
}
