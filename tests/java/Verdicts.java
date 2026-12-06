package apitool.generated;

import java.io.File;
import java.lang.reflect.Method;
import java.util.StringJoiner;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Prints the verdicts of the generated validators as JSON. Reads from stdin a list of jobs, each an
 * endpoint and its case files, and prints per job one array of booleans per case file.
 *
 * <p>Usage: {@code java apitool.generated.Verdicts < jobs.json}
 */
public final class Verdicts {
    private Verdicts() {}

    public static void main(String[] args) throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        StringJoiner jobs = new StringJoiner(",", "[", "]");
        for (JsonNode job : mapper.readTree(System.in).values()) {
            StringBuilder name = new StringBuilder();
            for (String part : job.get("endpoint").asString().split("[.]")) {
                name.append(Character.toUpperCase(part.charAt(0))).append(part.substring(1));
            }
            Method validate = Class.forName("apitool.generated." + name + "Validator").getMethod("validate", JsonNode.class);
            StringJoiner files = new StringJoiner(",", "[", "]");
            for (JsonNode file : job.get("files").values()) {
                StringJoiner verdicts = new StringJoiner(",", "[", "]");
                for (JsonNode entry : mapper.readTree(new File(file.asString())).values()) {
                    verdicts.add(String.valueOf(validate.invoke(null, entry.get("input"))));
                }
                files.add(verdicts.toString());
            }
            jobs.add(files.toString());
        }
        System.out.println(jobs);
    }
}
