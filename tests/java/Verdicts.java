package apitool.generated;

import java.io.File;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.List;
import java.util.StringJoiner;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Prints the reasons that the generated validators give as JSON. Reads from stdin a list of jobs, each an endpoint and
 * its case files, and prints per job one array per case file, which holds per case the list of reasons that
 * {@code check} gives: empty for an accepted input.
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
            Class<?> validator = Class.forName("apitool.generated." + name + "Validator");
            Method check = validator.getMethod("check", JsonNode.class);
            Method reasons = Class.forName(validator.getName() + "$InvalidInputException").getMethod("reasons");
            StringJoiner files = new StringJoiner(",", "[", "]");
            for (JsonNode file : job.get("files").values()) {
                StringJoiner lists = new StringJoiner(",", "[", "]");
                for (JsonNode entry : mapper.readTree(new File(file.asString())).values()) {
                    lists.add(mapper.writeValueAsString(reasonsOf(check, reasons, entry.get("input"))));
                }
                files.add(lists.toString());
            }
            jobs.add(files.toString());
        }
        System.out.println(jobs);
    }

    /** The reasons that {@code check} gives for {@code input}; one that names the fault where the records reject an input that it accepts. */
    private static Object reasonsOf(Method check, Method reasons, JsonNode input) throws Exception {
        try {
            return check.invoke(null, input) == null ? List.of("check returned null for an input without reasons") : List.of();
        } catch (InvocationTargetException exception) {
            if (reasons.getDeclaringClass().isInstance(exception.getCause())) {
                return reasons.invoke(exception.getCause());
            }
            throw exception;
        }
    }
}
