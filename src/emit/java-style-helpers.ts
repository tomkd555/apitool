import { shapedDefinitions } from "../core/depth.js";
import type { Spec } from "../core/schema.js";
import { stylesOf } from "./code.js";
import { bodyShape, PAIR, RAW_PAIRS, READ, shapeName, shapeOf, shapeParts } from "./java-request-reading.js";

/** The class that stands for the record `Shape` where a shape holds itself: a record cannot be filled after it is made. */
const CYCLIC_SHAPE = [
  "    private static final class Shape {",
  "        private final boolean json;",
  "        private Shape items;",
  "        private Map<String, Shape> properties;",
  "        private Shape other;",
  "",
  "        private Shape(boolean json, Shape items, Map<String, Shape> properties, Shape other) {",
  "            this.json = json;",
  "            this.items = items;",
  "            this.properties = properties;",
  "            this.other = other;",
  "        }",
  "",
  "        boolean json() {",
  "            return json;",
  "        }",
  "",
  "        Shape items() {",
  "            return items;",
  "        }",
  "",
  "        Map<String, Shape> properties() {",
  "            return properties;",
  "        }",
  "",
  "        Shape other() {",
  "            return other;",
  "        }",
  "    }",
];

/** The helpers of the decoding rule that builds a value from the pairs of a query or of a body. */
const FIELDS = [
  "    /** How the texts under a place are read: as JSON with {@code json}, else as received. {@code items}, {@code properties} and {@code other} hold the shapes of the places under an array and an object that are read as JSON or hold such a place. */",
  "    private record Shape(boolean json, Shape items, Map<String, Shape> properties, Shape other) {}",
  "",
  "    /** The shape of a place whose text is read as received. */",
  "    private static final Shape AS_TEXT = shape(false, null, Map.of(), null);",
  "",
  "    private static Shape shape(boolean json, Shape items, Map<String, Shape> properties, Shape other) {",
  "        return new Shape(json, items, properties, other);",
  "    }",
  "",
  "    /** A text, or the places under an object or an array. */",
  "    private sealed interface Node permits Text, Branch {}",
  "",
  "    private record Text(String text) implements Node {}",
  "",
  "    private record Branch(boolean array, Map<String, Node> children) implements Node {}",
  "",
  String.raw`    private static final Pattern BRACKETED = Pattern.compile("([^\\[\\]]+)((?:\\[[^\\[\\]]*\\])*)");`,
  '    private static final Pattern INDEX = Pattern.compile("(?:0|[1-9][0-9]*)?");',
  "",
  "    /** The steps of a name: {@code a[b][]} gives {@code a}, {@code b} and the empty step. A name outside the bracket form is one step. */",
  "    private static List<String> steps(String name) {",
  "        Matcher match = BRACKETED.matcher(name);",
  "        if (!match.matches() || match.group(2).isEmpty()) {",
  "            return List.of(name);",
  "        }",
  "        List<String> steps = new ArrayList<>();",
  "        steps.add(match.group(1));",
  "        String inner = match.group(2);",
  String.raw`        steps.addAll(List.of(inner.substring(1, inner.length() - 1).split("\\]\\[", -1)));`,
  "        return steps;",
  "    }",
  "",
  "    /** Puts {@code text} at the place that {@code path} leads to under {@code root}. Returns false for a place that holds a value already or a value of another kind. */",
  "    private static boolean place(Map<String, Node> root, List<String> path, String text) {",
  "        Map<String, Node> holder = root;",
  "        String key = path.get(0);",
  "        for (String step : path.subList(1, path.size())) {",
  "            boolean array = INDEX.matcher(step).matches();",
  "            Node next = holder.computeIfAbsent(key, ignored -> new Branch(array, new LinkedHashMap<>()));",
  "            if (!(next instanceof Branch branch) || branch.array() != array) {",
  "                return false;",
  "            }",
  "            holder = branch.children();",
  "            // An empty step stands for the next element of the array.",
  "            key = step.isEmpty() ? String.valueOf(holder.size()) : step;",
  "        }",
  "        return holder.putIfAbsent(key, new Text(text)) == null;",
  "    }",
  "",
  "    /** Whether each array at or under {@code node} holds its elements under the indices from 0 on. */",
  "    private static boolean whole(Node node) {",
  "        if (!(node instanceof Branch branch)) {",
  "            return true;",
  "        }",
  "        int index = 0;",
  "        for (Node child : branch.children().values()) {",
  "            if ((branch.array() && !branch.children().containsKey(String.valueOf(index))) || !whole(child)) {",
  "                return false;",
  "            }",
  "            index++;",
  "        }",
  "        return true;",
  "    }",
  "",
  "    /** The value of {@code node}: a text is read by {@code shape}, and the places under an array or an object by the shapes that {@code shape} holds for them. */",
  "    private static JsonNode valueOf(Node node, Shape shape) {",
  "        if (node instanceof Text leaf) {",
  "            return shape.json() ? read(leaf.text()) : MAPPER.stringNode(leaf.text());",
  "        }",
  "        Branch branch = (Branch) node;",
  "        if (branch.array()) {",
  "            ArrayNode elements = MAPPER.createArrayNode();",
  "            Shape items = Objects.requireNonNullElse(shape.items(), AS_TEXT);",
  "            for (int i = 0; i < branch.children().size(); i++) {",
  "                elements.add(valueOf(branch.children().get(String.valueOf(i)), items));",
  "            }",
  "            return elements;",
  "        }",
  "        ObjectNode properties = MAPPER.createObjectNode();",
  "        Shape other = Objects.requireNonNullElse(shape.other(), AS_TEXT);",
  "        for (Map.Entry<String, Node> child : branch.children().entrySet()) {",
  "            properties.set(child.getKey(), valueOf(child.getValue(), shape.properties().getOrDefault(child.getKey(), other)));",
  "        }",
  "        return properties;",
  "    }",
  "",
  "    /** The value of the fields that {@code pairs} hold, read by {@code shape}; null when the decoding rule cannot read the pairs. */",
  "    private static ObjectNode fields(List<Pair> pairs, Shape shape) {",
  "        Branch root = new Branch(false, new LinkedHashMap<>());",
  "        for (Pair pair : pairs) {",
  "            if (!place(root.children(), steps(pair.name()), pair.text())) {",
  "                return null;",
  "            }",
  "        }",
  "        return whole(root) ? (ObjectNode) valueOf(root, shape) : null;",
  "    }",
];

const FORM_PAIRS = [
  '    /** The pairs of form text: a part splits at its first "=". An empty part is left out. Throws for a broken percent sequence and for bytes that are no UTF-8. */',
  "    private static List<Pair> formPairs(String text) throws CharacterCodingException {",
  "        List<Pair> pairs = new ArrayList<>();",
  '        for (String part : text.split("&")) {',
  "            if (!part.isEmpty()) {",
  '                String[] sides = part.split("=", 2);',
  '                pairs.add(new Pair(formText(sides[0]), sides.length == 2 ? formText(sides[1]) : ""));',
  "            }",
  "        }",
  "        return pairs;",
  "    }",
  "",
  '    private static final Pattern PERCENT = Pattern.compile("%([0-9A-Fa-f]{2})|[^%]+|%");',
  "",
  '    /** The text of one side of a pair: "+" is a space and a percent sequence is a byte of UTF-8 text. */',
  "    private static String formText(String piece) throws CharacterCodingException {",
  "        ByteArrayOutputStream bytes = new ByteArrayOutputStream();",
  "        Matcher part = PERCENT.matcher(piece);",
  "        while (part.find()) {",
  "            if (part.group(1) != null) {",
  "                bytes.write(Integer.parseInt(part.group(1), 16));",
  '            } else if (part.group().equals("%")) {',
  '                throw new IllegalArgumentException("broken percent sequence");',
  "            } else {",
  "                bytes.writeBytes(part.group().replace('+', ' ').getBytes(StandardCharsets.UTF_8));",
  "            }",
  "        }",
  "        return StandardCharsets.UTF_8",
  "            .newDecoder()",
  "            .onMalformedInput(CodingErrorAction.REPORT)",
  "            .onUnmappableCharacter(CodingErrorAction.REPORT)",
  "            .decode(ByteBuffer.wrap(bytes.toByteArray()))",
  "            .toString();",
  "    }",
];

/** The helpers of the query items with a style and of a form body, each in the specs that use it. `queryPairs` is the platform's reader of the pairs of the query. */
export function styleHelpers(spec: Spec, queryPairs: string[]): string[][] {
  const styles = stylesOf(spec);
  const blocks: string[][] = [];
  const body = styles.form ? bodyShape(spec) : "";
  if (styles.read) blocks.push(READ);
  if (styles.paired || styles.form) blocks.push(PAIR);
  if (styles.paired) blocks.push(queryPairs, RAW_PAIRS);
  if (styles.fields) {
    const shaped = shapedDefinitions(spec);
    const parts = shaped.map((schema) => shapeParts(schema));
    const shapes = [...styles.items.filter((item) => item.style === "deepObject").map((item) => shapeOf(item.schema)), ...(styles.form ? [body] : []), ...parts.map((part) => part?.join(" "))].join(" ");
    const json = /\bAS_JSON\b/.test(shapes);
    blocks.push([FIELDS[0] as string, ...(shaped.length > 0 ? CYCLIC_SHAPE : [FIELDS[1] as string]), ...FIELDS.slice(2, 5), ...(json ? ["", "    /** The shape of a place whose text is read as JSON. */", "    private static final Shape AS_JSON = shape(true, null, Map.of(), null);"] : []), ...FIELDS.slice(5)]);
    if (shaped.length > 0) {
      // A definition that refers to itself needs its shape before the places under it have theirs, so each shape is filled once all exist.
      const fields = ["items", "properties", "other"];
      const filled = shaped.flatMap((schema, index) =>
        fields.flatMap((field, at) => {
          const value = parts[index]?.[at];
          return value === undefined || value === "null" || value === "Map.of()" ? [] : [`        ${shapeName(schema.definition as string)}.${field} = ${value};`];
        }),
      );
      blocks.push([...shaped.map((schema) => `    private static final Shape ${shapeName(schema.definition as string)} = shape(true, null, Map.of(), null);`), "", "    static {", ...filled, "    }"]);
    }
  }
  if (styles.form) blocks.push([`    private static final Shape BODY = ${body};`], FORM_PAIRS);
  return blocks;
}

/** The imports that the code of the query styles and of the form body needs. */
export function styleImports(spec: Spec): string[] {
  const styles = stylesOf(spec);
  const names: string[] = [];
  if (styles.arrays) names.push("tools.jackson.databind.node.ArrayNode");
  if (styles.paired || styles.form) names.push("java.util.ArrayList", "java.util.List");
  if (styles.paired) names.push("java.net.URLDecoder", "java.nio.charset.StandardCharsets", "java.util.Map");
  if (styles.fields) names.push("java.util.ArrayList", "java.util.LinkedHashMap", "java.util.List", "java.util.Map", "java.util.Objects", "java.util.regex.Matcher", "java.util.regex.Pattern");
  if (styles.form) names.push("java.io.ByteArrayOutputStream", "java.nio.ByteBuffer", "java.nio.charset.CharacterCodingException", "java.nio.charset.CodingErrorAction", "java.nio.charset.StandardCharsets");
  return names;
}
