package apitool.generated;

import java.io.File;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.StringJoiner;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Prints the verdicts of a generated validator as JSON: one array of booleans per case file.
 *
 * <p>Usage: {@code java apitool.generated.Verdicts <endpoint> <cases.json>...}
 */
public final class Verdicts {
    private Verdicts() {}

    public static void main(String[] args) throws Exception {
        StringBuilder name = new StringBuilder();
        for (String part : args[0].split("[.]")) {
            name.append(Character.toUpperCase(part.charAt(0))).append(part.substring(1));
        }
        Method validate = Class.forName("apitool.generated." + name + "Validator").getMethod("validate", JsonNode.class);
        ObjectMapper mapper = new ObjectMapper();
        List<String> files = new ArrayList<>();
        for (int i = 1; i < args.length; i++) {
            StringJoiner verdicts = new StringJoiner(",", "[", "]");
            for (JsonNode entry : mapper.readTree(new File(args[i])).values()) {
                verdicts.add(String.valueOf(validate.invoke(null, entry.get("input"))));
            }
            files.add(verdicts.toString());
        }
        System.out.println("[" + String.join(",", files) + "]");
    }
}
