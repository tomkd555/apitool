export const MAPPER = [
  "    private static final ObjectMapper MAPPER =",
  "        JsonMapper.builder()",
  "            .changeDefaultPropertyInclusion(value -> value.withValueInclusion(JsonInclude.Include.NON_NULL))",
  "            .disable(SerializationFeature.FAIL_ON_EMPTY_BEANS)",
  "            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)",
  "            .build();",
];

export const MAPPER_IMPORTS = [
  "com.fasterxml.jackson.annotation.JsonInclude",
  "tools.jackson.databind.DeserializationFeature",
  "tools.jackson.databind.JsonNode",
  "tools.jackson.databind.ObjectMapper",
  "tools.jackson.databind.SerializationFeature",
  "tools.jackson.databind.json.JsonMapper",
  "tools.jackson.databind.node.ObjectNode",
];
