import { entries, lookup, type Path, type YamlMap } from "./load-reader.js";
import { SchemaReader } from "./load-schemas.js";
import { asciiLower, HEADER_NAME } from "./requests.js";
import { API_KEY_PLACES, BINARY_TYPE, HTTP_SCHEMES, isScalarSchema, JSON_TYPE, type NamedOutput, OAUTH_FLOWS, type OAuthFlow, type OutputDef, type ResponseDef, type ResponseHeader, type SecurityScheme, TEXT_TYPE } from "./schema.js";

const RESPONSE_KEYS = ["status", "description", "schema", "headers", "contentType"];
const SCHEME_ID = /^[A-Za-z0-9._-]+$/;
const SCHEME_KEYS = {
  apiKey: ["id", "type", "in", "name"],
  http: ["id", "type", "scheme", "bearerFormat"],
  oauth2: ["id", "type", "flows", "scopes"],
  openIdConnect: ["id", "type", "openIdConnectUrl", "scopes"],
} as const;
const SCHEME_TYPES = Object.keys(SCHEME_KEYS) as Array<keyof typeof SCHEME_KEYS>;
/** The URLs that each flow of an `oauth2` scheme needs. */
const FLOW_URLS = {
  implicit: ["authorizationUrl"],
  password: ["tokenUrl"],
  clientCredentials: ["tokenUrl"],
  authorizationCode: ["authorizationUrl", "tokenUrl"],
} as const;
const JSON_SUFFIX_TYPE = /^[a-z0-9][a-z0-9!#$&^_.-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*\+json$/;

export class ResponseReader extends SchemaReader {
  /** The headers of a response: a name maps to `required` and a schema of a scalar type. */
  private responseHeaders(raw: unknown, path: Path): ResponseHeader[] {
    const headers: ResponseHeader[] = [];
    const names = new Set<string>();
    for (const [name, rawHeader] of entries(this.map(raw, path) ?? new Map())) {
      const at = [...path, name];
      const lowered = asciiLower(name);
      if (!HEADER_NAME.test(name)) {
        this.error(at, `Name a response header with the characters of an HTTP header name: ${name}`);
      } else if (lowered === "content-type") {
        this.error(at, 'Write the content type of a response under "contentType". The handler writes the header "content-type" from it.');
      } else if (names.has(lowered)) {
        this.error(at, `Give the headers of a response names that differ without regard to case: ${name}`);
      }
      names.add(lowered);
      const map = this.map(rawHeader, at, ["required", "schema"]);
      if (!map) continue;
      const required = lookup(map, "required");
      if (typeof required !== "boolean") this.error([...at, "required"], 'Write true or false for "required".');
      if (lookup(map, "schema") === undefined) {
        this.error(at, 'Write "schema".');
        continue;
      }
      const schema = this.schema(lookup(map, "schema"), [...at, "schema"], { input: false });
      if (!schema) continue;
      if (!isScalarSchema(schema)) {
        this.error([...at, "schema", "type"], "Write string, integer, number or boolean for the type of a response header.");
      } else if (typeof required === "boolean") {
        headers.push({ name, required, schema });
      }
    }
    return headers;
  }

  /** What a response carries apart from its status, or `undefined` after an error. */
  private responseDef(map: YamlMap, path: Path): ResponseDef | undefined {
    const before = this.errors.length;
    const def: ResponseDef = {};
    const description = this.text(map, "description", path);
    if (description !== undefined) def.description = description;
    const rawSchema = lookup(map, "schema");
    if (rawSchema !== undefined) {
      const schema = this.schema(rawSchema, [...path, "schema"], { input: false });
      if (schema) def.schema = schema;
    }
    const rawHeaders = lookup(map, "headers");
    const headers = rawHeaders === undefined ? [] : this.responseHeaders(rawHeaders, [...path, "headers"]);
    if (headers.length > 0) def.headers = headers;
    const contentType = lookup(map, "contentType");
    if (contentType !== undefined) {
      const plain = contentType === TEXT_TYPE || contentType === BINARY_TYPE;
      if (typeof contentType !== "string" || !(contentType === JSON_TYPE || JSON_SUFFIX_TYPE.test(contentType) || plain)) {
        this.error([...path, "contentType"], `Write ${JSON_TYPE}, a media type that ends in +json, ${TEXT_TYPE} or ${BINARY_TYPE} for "contentType".`);
      } else if (rawSchema === undefined) {
        this.error([...path, "contentType"], 'Write "contentType" for a response with a "schema".');
      } else {
        def.contentType = contentType;
        const body = def.schema;
        // The callback returns the text or the bytes themselves, so the schema holds nothing that JSON alone can write.
        const keywords = body?.type === "string" && (body.minLength ?? body.maxLength ?? body.enum ?? body.pattern ?? body.format ?? body.const) !== undefined;
        if (contentType === TEXT_TYPE && body && (body.type !== "string" || body.nullable)) {
          this.error([...path, "schema"], `Write a schema of the type string without "nullable" for a response of the content type ${TEXT_TYPE}.`);
        } else if (contentType === BINARY_TYPE && body && (body.type !== "string" || body.nullable || keywords || (body.formatHint ?? "binary") !== "binary")) {
          this.error([...path, "schema"], `Write "{ type: string }" or "{ type: string, format: binary }" as the schema of a response of the content type ${BINARY_TYPE}.`);
        }
      }
    }
    return this.errors.length === before ? def : undefined;
  }

  protected outputDef(raw: unknown, path: Path): OutputDef | undefined {
    const map = this.map(raw, path, RESPONSE_KEYS);
    if (!map) return undefined;
    const status = this.integer(map, "status", path, 100, 599);
    if (lookup(map, "status") === undefined) this.error(path, 'Write "status".');
    const def = this.responseDef(map, path);
    return status !== undefined && def ? { status, ...def } : undefined;
  }

  /** A response of `output` beside `accepted` and `rejected`: its status is an integer or the word `default`. */
  protected namedOutput(name: string, raw: unknown, path: Path): NamedOutput | undefined {
    const map = this.map(raw, path, RESPONSE_KEYS);
    if (!map) return undefined;
    const rawStatus = lookup(map, "status");
    let status: number | "default" | undefined;
    if (rawStatus === undefined) {
      this.error(path, 'Write "status".');
    } else if (rawStatus === "default") {
      status = "default";
    } else if (typeof rawStatus === "number" && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599) {
      status = rawStatus;
    } else {
      this.error([...path, "status"], 'Write an integer from 100 to 599 or the word default for "status".');
    }
    const def = this.responseDef(map, path);
    return status !== undefined && def ? { name, status, ...def } : undefined;
  }

  /** The flows of an `oauth2` scheme, or `undefined` after an error. */
  private flows(raw: unknown, path: Path): { [Flow in (typeof OAUTH_FLOWS)[number]]?: OAuthFlow } | undefined {
    const before = this.errors.length;
    const map = this.map(raw, path, OAUTH_FLOWS);
    if (!map) return undefined;
    const flows: { [Flow in (typeof OAUTH_FLOWS)[number]]?: OAuthFlow } = {};
    for (const name of OAUTH_FLOWS) {
      const rawFlow = lookup(map, name);
      if (rawFlow === undefined) continue;
      const at: Path = [...path, name];
      const flowMap = this.map(rawFlow, at, [...FLOW_URLS[name], "refreshUrl", "scopes"]);
      if (!flowMap) continue;
      const flow: OAuthFlow = { scopes: {} };
      for (const key of FLOW_URLS[name]) {
        const url = this.needed(flowMap, key, at);
        if (url !== undefined) flow[key] = url;
      }
      const refreshUrl = this.text(flowMap, "refreshUrl", at);
      if (refreshUrl !== undefined) flow.refreshUrl = refreshUrl;
      const rawScopes = lookup(flowMap, "scopes");
      if (rawScopes === undefined) this.error(at, 'Write "scopes".');
      const scopes = rawScopes === undefined ? undefined : this.map(rawScopes, [...at, "scopes"]);
      for (const [scope, description] of scopes ? entries(scopes) : []) {
        if (typeof description === "string") flow.scopes[scope] = description;
        else this.error([...at, "scopes", scope], `Write the description of the scope "${scope}" as a string.`);
      }
      // The documents write the URLs before the scopes.
      const { scopes: offered, ...urls } = flow;
      flows[name] = { ...urls, scopes: offered };
    }
    if (this.errors.length === before && Object.keys(flows).length === 0) {
      this.error(path, `Write one or more of ${OAUTH_FLOWS.join(", ")} in "flows".`);
    }
    return this.errors.length === before ? flows : undefined;
  }

  /** The security schemes of the endpoint, or `undefined` for a spec without the key. */
  protected security(root: YamlMap): SecurityScheme[] | undefined {
    const raw = lookup(root, "security");
    if (raw === undefined) return undefined;
    if (!Array.isArray(raw) || raw.length === 0) {
      this.error(["security"], 'Write "security" as a list of one or more schemes.');
      return undefined;
    }
    const schemes: SecurityScheme[] = [];
    const ids = new Set<string>();
    raw.forEach((rawScheme, index) => {
      const path: Path = ["security", index];
      const map = this.map(rawScheme, path);
      if (!map) return;
      const before = this.errors.length;
      const id = lookup(map, "id");
      if (typeof id !== "string" || !SCHEME_ID.test(id)) {
        this.error([...path, "id"], 'Write "id" as a string of letters, digits, ".", "-" and "_".');
        return;
      }
      if (ids.has(id)) this.error([...path, "id"], `The scheme id "${id}" appears more than once.`);
      ids.add(id);
      const type = this.member(map, "type", path, SCHEME_TYPES);
      if (type === undefined) return;
      this.map(map, path, SCHEME_KEYS[type]);
      let scheme: SecurityScheme | undefined;
      if (type === "apiKey") {
        const place = this.member(map, "in", path, API_KEY_PLACES);
        const name = this.needed(map, "name", path);
        if (place !== undefined && name !== undefined) scheme = { id, type, in: place, name };
      } else if (type === "http") {
        const httpScheme = this.member(map, "scheme", path, HTTP_SCHEMES);
        const bearerFormat = this.text(map, "bearerFormat", path);
        if (bearerFormat !== undefined && httpScheme === "basic") this.error([...path, "bearerFormat"], 'Write "bearerFormat" for the scheme bearer.');
        if (httpScheme !== undefined) scheme = { id, type, scheme: httpScheme, ...(bearerFormat === undefined ? {} : { bearerFormat }) };
      } else if (type === "oauth2") {
        const rawFlows = lookup(map, "flows");
        if (rawFlows === undefined) this.error(path, 'Write "flows".');
        const flows = rawFlows === undefined ? undefined : this.flows(rawFlows, [...path, "flows"]);
        const scopes = this.texts(map, "scopes", path) ?? [];
        if (flows) {
          const offered = new Set(Object.values(flows).flatMap((flow) => Object.keys(flow.scopes)));
          for (const scope of scopes) {
            if (!offered.has(scope)) this.error([...path, "scopes"], `Write scopes that a flow of the scheme offers. No flow offers "${scope}".`);
          }
          scheme = { id, type, flows, scopes };
        }
      } else {
        const openIdConnectUrl = this.needed(map, "openIdConnectUrl", path);
        const scopes = this.texts(map, "scopes", path) ?? [];
        if (openIdConnectUrl !== undefined) scheme = { id, type, openIdConnectUrl, scopes };
      }
      if (scheme && this.errors.length === before) schemes.push(scheme);
    });
    return schemes;
  }
}
