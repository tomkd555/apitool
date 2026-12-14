import type { Spec } from "../core/schema.js";
import { CodeWriter } from "./code.js";
import { CASES_PER_METHOD } from "./java-cases.js";
import { PACKAGE_PATH, quote, readersOf } from "./java.js";

export function writeCheckMethods(w: CodeWriter, owner: string): void {
  w.line("    /** Runs {@code change} on valid inputs: check returns each changed input when {@code expected}, else rejects it, with {@code reason} among its reasons unless {@code reason} is null. */");
  w.line("    private static void check(boolean expected, String reason, BiFunction<JsonNode, Random, JsonNode> change) {");
  w.line("        Random random = new Random(SEED);");
  w.line("        int discarded = 0;");
  w.line("        int index = 1;");
  w.line("        while (index <= RUNS) {");
  w.line("            JsonNode input = VALID_INPUT.next(random);");
  w.line("            if (!satisfiesRules(input)) {");
  w.line("                discarded += 1;");
  w.line("                if (discarded > MAX_DISCARDED) {");
  w.line('                    fail("more than " + MAX_DISCARDED + " generated inputs break a rule (seed " + SEED + ")");');
  w.line("                }");
  w.line("                continue;");
  w.line("            }");
  w.line("            JsonNode changed = change.apply(input, random);");
  w.line("            if (!decided(changed, expected, reason)) {");
  w.line('                fail("input " + index + " of seed " + SEED + " was " + (expected ? "rejected" : "accepted") + ": " + changed);');
  w.line("            }");
  w.line("            index += 1;");
  w.line("        }");
  w.line("    }");
  w.line();
  w.line("    /** Whether check returns {@code input} when {@code expected}, else rejects it, with {@code reason} among its reasons unless {@code reason} is null. */");
  w.line("    private static boolean decided(JsonNode input, boolean expected, String reason) {");
  w.line("        try {");
  w.line(`            return ${owner}.check(input) != null && expected;`);
  w.line(`        } catch (${owner}.InvalidInputException exception) {`);
  w.line("            return !expected && (reason == null || exception.reasons().contains(reason));");
  w.line("        }");
  w.line("    }");
  w.line();
}

export function writePatternMethods(w: CodeWriter, spec: Spec, owner: string, testClass: string): void {
  w.line("    private static final JsonNode PATTERNS = loadPatterns();");
  w.line();
  w.line("    private static JsonNode loadPatterns() {");
  w.line(`        try (InputStream stream = ${testClass}.class.getResourceAsStream(${quote(`/${PACKAGE_PATH}/${spec.endpoint}.patterns.json`)})) {`);
  w.line("            return MAPPER.readTree(stream);");
  w.line("        } catch (IOException exception) {");
  w.line("            throw new UncheckedIOException(exception);");
  w.line("        }");
  w.line("    }");
  w.line();
  w.line("    /** The patterns whose {@code expected} is {@code expected}. The same input gets the same verdict, so a pattern whose input an earlier pattern holds is left out. */");
  w.line("    private static Stream<JsonNode> patterns(String expected) {");
  w.line("        java.util.Set<JsonNode> inputs = new java.util.HashSet<>();");
  w.line("        return PATTERNS.values().stream()");
  w.line('            .filter(pattern -> inputs.add(pattern.get("input")))');
  w.line('            .filter(pattern -> pattern.get("expected").stringValue().equals(expected))');
  w.line("            .toList()");
  w.line("            .stream();");
  w.line("    }");
  w.line();
  w.line("    static Stream<Arguments> acceptedPatterns() {");
  w.line('        return patterns("accept").map(pattern -> Arguments.of(pattern.get("id").stringValue(), pattern.get("input")));');
  w.line("    }");
  w.line();
  w.line("    static Stream<Arguments> rejectedPatterns() {");
  w.line('        return patterns("reject").map(pattern -> Arguments.of(pattern.get("id").stringValue(), pattern.get("input"), pattern.get("reason").stringValue()));');
  w.line("    }");
  w.line();
  w.line("    static Stream<Arguments> rulePatterns() {");
  w.line("        return PATTERNS.values().stream()");
  w.line('            .filter(pattern -> pattern.has("reason") && pattern.get("reason").stringValue().startsWith("rule:"))');
  w.line('            .map(pattern -> Arguments.of(pattern.get("id").stringValue(), pattern.get("input"), pattern.get("reason").stringValue()));');
  w.line("    }");
  w.line();
  w.line('    @ParameterizedTest(name = "{0}")');
  w.line('    @MethodSource("acceptedPatterns")');
  w.line("    void acceptsPattern(String id, JsonNode input) {");
  w.line(`        assertNotNull(${owner}.check(input), id);`);
  w.line("    }");
  w.line();
  w.line('    @ParameterizedTest(name = "{0}", allowZeroInvocations = true)');
  w.line('    @MethodSource("rejectedPatterns")');
  w.line("    void rejectsPattern(String id, JsonNode input, String reason) {");
  w.line(`        ${owner}.InvalidInputException thrown = assertThrows(${owner}.InvalidInputException.class, () -> ${owner}.check(input), id);`);
  w.line('        assertTrue(thrown.reasons().contains(reason), id + ": " + thrown.reasons());');
  w.line("        // The records and their constraints reject the pattern as well.");
  w.line(`        assertNull(${owner}.typed(input), id);`);
  w.line("    }");
  w.line();
  w.line('    @ParameterizedTest(name = "{0}", allowZeroInvocations = true)');
  w.line('    @MethodSource("rulePatterns")');
  w.line("    void givesRuleReason(String id, JsonNode input, String reason) {");
  w.line(`        ${owner}.InvalidInputException thrown = assertThrows(${owner}.InvalidInputException.class, () -> ${owner}.check(input), id);`);
  w.line("        assertEquals(List.of(reason), thrown.reasons(), id);");
  w.line("    }");
  w.line();
}

export function writeInputTests(w: CodeWriter, inputs: Array<{ id: string; text: string; expression: string }>, owner: string): void {
  w.line("    static Stream<Arguments> inputs() {");
  w.line("        return Stream.of(");
  inputs.forEach(({ id, text, expression }, index) => {
    w.line(`            Arguments.of(${quote(id)}, json(${quote(text)}), (Supplier<Object>) () -> ${expression})${index === inputs.length - 1 ? ");" : ","}`);
  });
  w.line("    }");
  w.line();
  w.line('    @ParameterizedTest(name = "{0}")');
  w.line('    @MethodSource("inputs")');
  w.line("    void readsInput(String id, JsonNode input, Supplier<Object> expected) {");
  w.line(`        assertEquals(expected.get(), ${owner}.check(input), id);`);
  w.line("    }");
  w.line();
}

export function writeOutputTests(w: CodeWriter, outputs: Array<{ id: string; accepted: boolean; expression: string }>, outputParts: string[], owner: string): void {
  w.line("    private static final Validator OUTPUT_VALIDATOR =");
  w.line("        Validation.byDefaultProvider()");
  w.line("            .configure()");
  w.line(`            .messageInterpolator(new ${owner}.PlainMessages())`);
  w.line("            .buildValidatorFactory()");
  w.line("            .getValidator();");
  w.line();
  const listed = (name: string, modifier: string, cases: typeof outputs): void => {
    w.line(`    ${modifier}static Stream<Arguments> ${name}() {`);
    w.line("        return Stream.of(");
    cases.forEach(({ id, accepted, expression }, index) => {
      w.line(`            Arguments.of(${quote(id)}, ${accepted}, (Supplier<Object>) () -> ${expression})${index === cases.length - 1 ? ");" : ","}`);
    });
    w.line("    }");
    w.line();
  };
  w.line("    /** Each value is built in a lambda so that no method grows past the JVM limit. */");
  if (outputs.length <= CASES_PER_METHOD) {
    listed("outputs", "", outputs);
  } else {
    w.line("    static Stream<Arguments> outputs() {");
    w.line(`        return Stream.of(${outputParts.map((name) => `${name}()`).join(", ")}).flatMap(part -> part);`);
    w.line("    }");
    w.line();
    outputParts.forEach((name, index) => listed(name, "private ", outputs.slice(index * CASES_PER_METHOD, (index + 1) * CASES_PER_METHOD)));
  }
  w.line('    @ParameterizedTest(name = "{0}")');
  w.line('    @MethodSource("outputs")');
  w.line("    void decidesOutput(String id, boolean accepted, Supplier<Object> value) {");
  w.line("        assertEquals(accepted, OUTPUT_VALIDATOR.validate(value.get()).isEmpty(), id);");
  w.line("    }");
  w.line();
}

export function writeMemberTests(w: CodeWriter, owner: string, readers: ReturnType<typeof readersOf>): void {
  w.line("    @Test");
  w.line('    @DisplayName("returns each message template unchanged")');
  w.line("    void returnsTemplateUnchanged() {");
  w.line(`        ${owner}.PlainMessages messages = new ${owner}.PlainMessages();`);
  w.line('        assertEquals("{template}", messages.interpolate("{template}", null));');
  w.line('        assertEquals("{template}", messages.interpolate("{template}", null, Locale.ROOT));');
  w.line("    }");
  w.line();
  if (readers.bool) {
    w.line("    @Test");
    w.line('    @DisplayName("reads a boolean")');
    w.line("    void readsBoolean() throws " + owner + ".Mismatch {");
    w.line(`        assertEquals(Boolean.TRUE, ${owner}.bool(NODES.booleanNode(true)));`);
    w.line(`        assertEquals(Boolean.FALSE, ${owner}.bool(NODES.booleanNode(false)));`);
    w.line("    }");
    w.line();
  }
  if (readers.integer) {
    w.line("    @Test");
    w.line('    @DisplayName("reads an integer of at most 9007199254740991 in absolute value")');
    w.line("    void readsSafeIntegers() throws " + owner + ".Mismatch {");
    w.line(`        assertEquals(5L, ${owner}.integer(json("5")));`);
    w.line(`        assertEquals(9007199254740991L, ${owner}.integer(json("9007199254740991")));`);
    w.line(`        assertEquals(-9007199254740991L, ${owner}.integer(json("-9007199254740991")));`);
    w.line("    }");
    w.line();
    w.line("    @Test");
    w.line('    @DisplayName("refuses an integer above 9007199254740991 in absolute value")');
    w.line("    void refusesUnsafeIntegers() {");
    w.line(`        assertThrows(${owner}.Mismatch.class, () -> ${owner}.integer(json("9007199254740992")));`);
    w.line(`        assertThrows(${owner}.Mismatch.class, () -> ${owner}.integer(json("-9007199254740992")));`);
    w.line("    }");
    w.line();
  }
  if (readers.integer64) {
    w.line("    @Test");
    w.line('    @DisplayName("reads an integer that a long holds")');
    w.line("    void readsLongIntegers() throws " + owner + ".Mismatch {");
    w.line(`        assertEquals(9223372036854775807L, ${owner}.integer64(json("9223372036854775807")));`);
    w.line(`        assertEquals(-9223372036854775808L, ${owner}.integer64(json("-9223372036854775808")));`);
    w.line("    }");
    w.line();
    w.line("    @Test");
    w.line('    @DisplayName("refuses an integer that no long holds")');
    w.line("    void refusesBeyondLong() {");
    w.line(`        assertThrows(${owner}.Mismatch.class, () -> ${owner}.integer64(json("9223372036854775808")));`);
    w.line(`        assertThrows(${owner}.Mismatch.class, () -> ${owner}.integer64(json("-9223372036854775809")));`);
    w.line("    }");
    w.line();
  }
  if (readers.number) {
    w.line("    @Test");
    w.line('    @DisplayName("reads a number as a double")');
    w.line("    void readsNumbers() throws " + owner + ".Mismatch {");
    w.line(`        assertEquals(1.5, ${owner}.number(json("1.5")));`);
    w.line(`        assertEquals(-2.0, ${owner}.number(json("-2")));`);
    w.line("    }");
    w.line();
  }
}

export function writeCheckTests(w: CodeWriter, owner: string, finite: boolean, unique: boolean): void {
  if (finite) {
    w.line("    @Test");
    w.line('    @DisplayName("refuses NaN and the infinities as a finite number")');
    w.line("    void refusesNonFiniteNumbers() {");
    w.line(`        ${owner}.FiniteNumberCheck finite = new ${owner}.FiniteNumberCheck();`);
    w.line("        assertFalse(finite.isValid(Double.NaN, null));");
    w.line("        assertFalse(finite.isValid(Double.POSITIVE_INFINITY, null));");
    w.line("        assertFalse(finite.isValid(Double.NEGATIVE_INFINITY, null));");
    w.line("        assertTrue(finite.isValid(1.5, null));");
    w.line("        assertTrue(finite.isValid(null, null));");
    w.line("    }");
    w.line();
  }
  if (unique) {
    w.line("    @Test");
    w.line('    @DisplayName("takes 0.0 and -0.0 as equal elements")');
    w.line("    void comparesElements() {");
    w.line(`        ${owner}.UniqueItemsCheck unique = new ${owner}.UniqueItemsCheck();`);
    w.line("        assertFalse(unique.isValid(List.of(0.0, 1.0, -0.0), null));");
    w.line("        assertFalse(unique.isValid(List.of(1L, 2L, 1L), null));");
    w.line("        assertTrue(unique.isValid(List.of(0.0, 1.0), null));");
    w.line("        assertTrue(unique.isValid(null, null));");
    w.line("    }");
    w.line();
  }
}
