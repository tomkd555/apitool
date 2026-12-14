import { toText } from "../core/json.js";
import { whenValue } from "../core/matrix.js";
import { className, isInt64, type Platform, ROOT, type Schema, type Spec } from "../core/schema.js";
import { testPlan, type TestPlan } from "../core/testplan.js";
import { CodeWriter, type GeneratedFile } from "./code.js";
import { CASES_PER_METHOD, generator, inputCases, isWide, outputCases, usesUnique } from "./java-cases.js";
import { TEST_HELPERS, UNIQUE_HELPERS } from "./java-test-helpers.js";
import { writeCheckMethods, writeCheckTests, writeInputTests, writeMemberTests, writeOutputTests, writePatternMethods } from "./java-test-methods.js";
import { declareTypes, double, header, long, Names, PACKAGE, PACKAGE_PATH, quote, readersOf, upperCamel } from "./java.js";

export function testFile(spec: Spec, patterns: string, platform: Platform | undefined): GeneratedFile {
  const plan = testPlan(spec);
  const owner = `${className(spec.endpoint)}Validator`;
  const testClass = `${owner}Test`;
  const declared = declareTypes(spec, owner);
  const outputs = outputCases(spec, owner, declared);
  const inputs = inputCases(spec, patterns, owner, declared);
  const finite = declared.types.uses.finite;
  const unique = declared.types.uses.unique;
  const wide = [...plan.items.map(({ gen }) => gen), ...plan.violations.flatMap(({ gen }) => (gen === null ? [] : [gen]))].some(isWide);
  const w = new CodeWriter();
  const readers = readersOf(spec);
  const outputParts = Array.from({ length: Math.ceil(outputs.length / CASES_PER_METHOD) }, (_, index) => `outputs${index + 1}`);
  const methodNames = new Names(["patterns", "rulePatterns", "acceptsPattern", "rejectsPattern", "givesRuleReason", "decided", "inputs", "readsInput", "check", "outputs", ...outputParts, "decidesOutput", "returnsTemplateUnchanged", "readsBoolean", "readsSafeIntegers", "refusesUnsafeIntegers", "readsLongIntegers", "refusesBeyondLong", "readsNumbers", "refusesNonFiniteNumbers", "comparesElements"]);
  // The item `$root` is the body of the input, so it is set and removed without a name.
  let setsBody = false;
  let removesBody = false;
  const setItem = (input: string, item: { location: string; name: string }, value: string): string => {
    if (item.name !== ROOT) return `withItem(${input}, ${quote(item.location)}, ${quote(item.name)}, ${value})`;
    setsBody = true;
    return `withBody(${input}, ${value})`;
  };
  const removeItem = (input: string, item: { location: string; name: string }): string => {
    if (item.name !== ROOT) return `withoutItem(${input}, ${quote(item.location)}, ${quote(item.name)})`;
    removesBody = true;
    return `withoutBody(${input})`;
  };

  w.line(header(spec, platform));
  w.line(`package ${PACKAGE};`);
  w.line();
  writeTestImports(w, finite || unique, outputs.length > 0, inputs.length > 0);
  w.line();
  w.line(`class ${testClass} {`);
  w.line("    private static final long SEED = 0L;");
  w.line("    private static final int RUNS = 100;");
  w.line("    private static final int MAX_DISCARDED = 10_000;");
  w.line("    private static final ObjectMapper MAPPER = new ObjectMapper();");
  w.line("    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;");
  w.line(`    private static final String LETTERS = ${quote("abcXYZ019 _-éあ\u{1F600}")};`);
  w.line();
  writeValidInput(w, spec, plan);
  const comparesExactly = writeSatisfiesRules(w, spec);
  writeCheckMethods(w, owner);
  writePatternMethods(w, spec, owner, testClass);
  if (inputs.length > 0) writeInputTests(w, inputs, owner);
  if (outputs.length > 0) writeOutputTests(w, outputs, outputParts, owner);
  writeMemberTests(w, owner, readers);
  writeCheckTests(w, owner, finite, unique);
  writePropertyTests(w, plan, methodNames, setItem, removeItem);
  writeRuleTests(w, spec, plan, methodNames, setItem, removeItem);
  w.line();
  if (setsBody) {
    w.block(["    private static JsonNode withBody(JsonNode input, JsonNode value) {", "        ObjectNode changed = (ObjectNode) input.deepCopy();", '        changed.set("body", value);', "        return changed;", "    }", ""]);
  }
  if (removesBody) {
    w.block(["    private static JsonNode withoutBody(JsonNode input) {", "        ObjectNode changed = (ObjectNode) input.deepCopy();", '        changed.remove("body");', "        return changed;", "    }", ""]);
  }
  w.block(TEST_HELPERS(wide));
  if (comparesExactly) {
    w.block([
      "",
      "    /** Compares as decimals: a double would round an integer above 2^53. */",
      "    private static boolean isExactly(JsonNode node, long value) {",
      "        return node != null && node.isNumber() && node.decimalValue().compareTo(BigDecimal.valueOf(value)) == 0;",
      "    }",
    ]);
  }
  if (plan.items.some(({ gen }) => usesUnique(gen))) w.block(UNIQUE_HELPERS);
  w.line("}");
  return w.file(`test/java/${PACKAGE_PATH}/${testClass}.java`);
}

type SetItem = (input: string, item: { location: string; name: string }, value: string) => string;
type RemoveItem = (input: string, item: { location: string; name: string }) => string;

function writeTestImports(w: CodeWriter, asserts: boolean, hasOutputs: boolean, hasInputs: boolean): void {
  for (const name of [
    "static org.junit.jupiter.api.Assertions.assertEquals",
    ...(asserts ? ["static org.junit.jupiter.api.Assertions.assertFalse"] : []),
    "static org.junit.jupiter.api.Assertions.assertNotNull",
    "static org.junit.jupiter.api.Assertions.assertNull",
    "static org.junit.jupiter.api.Assertions.assertThrows",
    "static org.junit.jupiter.api.Assertions.assertTrue",
    "static org.junit.jupiter.api.Assertions.fail",
  ]) {
    w.line(`import ${name};`);
  }
  w.line();
  for (const name of [
    ...(hasOutputs ? ["jakarta.validation.Validation", "jakarta.validation.Validator"] : []),
    ...(hasOutputs || hasInputs ? ["java.util.function.Supplier"] : []),
    "java.io.IOException",
    "java.io.InputStream",
    "java.io.UncheckedIOException",
    "java.math.BigDecimal",
    "java.math.BigInteger",
    "java.util.List",
    "java.util.Locale",
    "java.util.Map",
    "java.util.Random",
    "java.util.function.BiFunction",
    "java.util.stream.Collectors",
    "java.util.stream.Stream",
    "org.junit.jupiter.api.DisplayName",
    "org.junit.jupiter.api.Test",
    "org.junit.jupiter.params.ParameterizedTest",
    "org.junit.jupiter.params.provider.Arguments",
    "org.junit.jupiter.params.provider.MethodSource",
    "tools.jackson.databind.JsonNode",
    "tools.jackson.databind.ObjectMapper",
    "tools.jackson.databind.node.ArrayNode",
    "tools.jackson.databind.node.JsonNodeFactory",
    "tools.jackson.databind.node.ObjectNode",
  ].sort()) {
    w.line(`import ${name};`);
  }
}

function writeValidInput(w: CodeWriter, spec: Spec, plan: TestPlan): void {
  if (plan.items.length === 0) {
    w.line("    private static final Map<String, Gen> ITEMS = Map.of();");
  } else {
    w.line("    private static final Map<String, Gen> ITEMS =");
    w.line("        Map.ofEntries(");
    plan.items.forEach(({ item, gen }, index) => {
      w.line(`            Map.entry(${quote(item.name)}, ${generator(gen, "            ")})${index === plan.items.length - 1 ? ");" : ","}`);
    });
  }
  w.line();
  w.line(spec.locations.length === 0 ? "    private static final Gen VALID_INPUT = objects();" : "    private static final Gen VALID_INPUT =");
  if (spec.locations.length > 0) w.line("        objects(");
  spec.locations.forEach((location, index) => {
    const own = spec.items.filter((item) => item.location === location);
    const end = index === spec.locations.length - 1 ? ");" : ",";
    if (own[0]?.name === ROOT) {
      w.line(`            field(${quote(location)}, ITEMS.get(${quote(ROOT)}), true)${end}`);
      return;
    }
    if (own.length === 0) {
      w.line(`            field(${quote(location)}, objects(), true)${end}`);
      return;
    }
    w.line(`            field(`);
    w.line(`                ${quote(location)},`);
    w.line("                objects(");
    own.forEach((item, position) => {
      w.line(`                    field(${quote(item.name)}, ITEMS.get(${quote(item.name)}), ${item.required})${position === own.length - 1 ? ")," : ","}`);
    });
    w.line(`                true)${end}`);
  });
  w.line();
}

function writeSatisfiesRules(w: CodeWriter, spec: Spec): boolean {
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
  const node = (name: string): string => `input.get(${quote(locationOf(name))}).get(${quote(name)})`;
  let comparesExactly = false;
  w.line("    private static boolean satisfiesRules(JsonNode input) {");
  if (spec.rules.length === 0) {
    w.line("        return true;");
  } else {
    spec.rules.forEach((rule, index) => {
      const when = rule.when.map(({ item, value, present }) => {
        if (present !== undefined) return `${node(item)} ${present ? "!=" : "=="} null`;
        if (typeof value === "string") return `isString(${node(item)}, ${quote(value)})`;
        if (typeof value === "boolean") return `isBoolean(${node(item)}, ${value})`;
        if (isInt64(spec.items.find((candidate) => candidate.name === item)?.schema as Schema)) {
          comparesExactly = true;
          return `isExactly(${node(item)}, ${long(value)})`;
        }
        return `isNumber(${node(item)}, ${double(value)})`;
      });
      const then = [...rule.require.map((name) => `${node(name)} != null`), ...rule.forbid.map((name) => `${node(name)} == null`)];
      const clause = `(!(${when.join(" && ")}) || (${then.join(" && ")}))`;
      const end = index === spec.rules.length - 1 ? ";" : "";
      w.line(index === 0 ? `        return ${clause}${end}` : `            && ${clause}${end}`);
    });
  }
  w.line("    }");
  w.line();
  return comparesExactly;
}

function writePropertyTests(w: CodeWriter, plan: TestPlan, methodNames: Names, setItem: SetItem, removeItem: RemoveItem): void {
  w.line("    @Test");
  w.line('    @DisplayName("accepts every input that meets all constraints")');
  w.line("    void acceptsEveryInputThatMeetsAllConstraints() {");
  w.line("        check(true, null, (input, random) -> input);");
  w.line("    }");

  for (const violation of plan.violations) {
    w.line();
    w.line("    @Test");
    if (violation.keyword === "required") {
      w.line(`    @DisplayName(${quote(`rejects an input without ${violation.node}`)})`);
      w.line(`    void ${methodNames.take(`rejectsAnInputWithout${upperCamel(violation.node) || "Item"}`)}() {`);
    } else {
      w.line(`    @DisplayName(${quote(`rejects an input whose ${violation.node} violates ${violation.keyword}`)})`);
      w.line(`    void ${methodNames.take(`rejectsAnInputWhose${upperCamel(violation.node) || "Item"}Violates${upperCamel(violation.keyword)}`)}() {`);
    }
    if (violation.gen === null) {
      w.line(`        check(false, ${quote(`required:${violation.node}`)}, (input, random) -> ${removeItem("input", violation.item)});`);
    } else {
      w.line(`        Gen invalid = ${generator(violation.gen, "        ")};`);
      // A value that a generator builds to break one keyword may break a keyword that comes before it, so the reason is checked where the input lacks an item.
      const reason = violation.keyword === "required" ? quote(`required:${violation.node}`) : "null";
      w.line(`        check(false, ${reason}, (input, random) -> ${setItem("input", violation.item, "invalid.next(random)")});`);
    }
    w.line("    }");
  }
}

function writeRuleTests(w: CodeWriter, spec: Spec, plan: TestPlan, methodNames: Names, setItem: SetItem, removeItem: RemoveItem): void {
  const locationOf = (name: string): string => spec.items.find((item) => item.name === name)?.location as string;
  for (const { rule, options } of plan.rules) {
    w.line();
    w.line("    @Test");
    w.line(`    @DisplayName(${quote(`rejects an input that violates rule ${rule.id}`)})`);
    w.line(`    void ${methodNames.take(`rejectsAnInputThatViolatesRule${upperCamel(rule.id) || "Rule"}`)}() {`);
    w.line("        check(");
    w.line("            false,");
    w.line(`            ${quote(`rule:${rule.id}`)},`);
    w.line("            (input, random) -> {");
    w.line("                JsonNode changed = input;");
    for (const entry of rule.when) {
      const value = whenValue(spec, entry);
      const place = { location: locationOf(entry.item), name: entry.item };
      w.line(`                changed = ${value === undefined ? removeItem("changed", place) : setItem("changed", place, `json(${quote(toText(value))})`)};`);
    }
    w.line(`                int way = random.nextInt(${options.length});`);
    options.forEach((option, index) => {
      w.line(`                if (way == ${index}) {`);
      w.line(
        option.kind === "remove"
          ? `                    changed = ${removeItem("changed", option.item)};`
          : `                    changed = ${setItem("changed", option.item, `ITEMS.get(${quote(option.item.name)}).next(random)`)};`,
      );
      w.line("                }");
    });
    w.line("                return changed;");
    w.line("            });");
    w.line("    }");
  }
}
