import { asciiLower, asciiUpper, BOUNDARY, CONTENT_TYPE, decodeRequest, partName, putBytes, responseOf, toBytes, type WireRequest } from "./requests.js";
import { fieldParts, multipartBody, type Part, partHead } from "./request-build.js";
import { unusedName } from "./request-cases.js";
import { fullValue } from "./wire-cases.js";
import { type Json, MULTIPART_TYPE, partSchema, type Spec } from "./schema.js";

/** The requests that show each row of the reading of a multipart body, on the accepted request `base`. */
export function multipartCases(spec: Spec, base: WireRequest): WireRequest[] {
  const send = (parts: Part[], from = base): WireRequest => {
    const request = structuredClone(from);
    putBytes(request, multipartBody(parts));
    return request;
  };
  const accepts = (request: WireRequest): boolean => responseOf(spec, decodeRequest(spec, request)).response === "accepted";
  const fields = (decodeRequest(spec, base) as { body?: Json }).body as Json;
  const full = Object.fromEntries(spec.items.filter((item) => item.location === "body").map((item): [string, Json] => [item.name, fullValue(item.schema)]));
  // A body that holds a part of each item, where the request stays accepted with it.
  const parts = [full, fields].map((body) => fieldParts(spec, body)).find((candidate) => candidate !== undefined && candidate.length > 0 && accepts(send(candidate)));
  if (parts === undefined) return [];
  const isFile = (part: Part): boolean => part.head.includes("filename=");
  const whole = send(parts);
  const out: WireRequest[] = [whole];

  out.push(...contentTypeCases(spec, whole, parts));

  // The lines of the boundary: text before the first and after the last, a body that ends without the last, and line ends of another kind.
  const raw = multipartBody(parts);
  const last = `--${BOUNDARY}--\r\n`;
  const body = (bytes: string): WireRequest => {
    const request = structuredClone(whole);
    putBytes(request, bytes);
    return request;
  };
  for (const bytes of boundaryLines(raw, last)) out.push(body(bytes));

  // The headers and the content of one part: the first part of text, else the first part.
  const at = Math.max(0, parts.findIndex((part) => !isFile(part)));
  const chosen = parts[at] as Part;
  const swapped = (part: Part): WireRequest => send(parts.map((other, index) => (index === at ? part : other)));
  const lines = chosen.head.split("\r\n");
  const line = lines[0] as string;
  const value = line.slice(line.indexOf(":") + 2);
  const quoted = value.split("; ")[1] as string;
  const name = quoted.slice('name="'.length, -1);
  for (const head of headVariants(lines, value, quoted, name)) {
    out.push(swapped({ head: head.join("\r\n"), content: chosen.content }));
  }
  // One more piece in four forms: a part without a disposition whose content is the head of a part, a piece without an empty line after its head, with and without a letter at its end, and a part whose name starts with a colon.
  const extra = partHead("apitool_x");
  out.push(
    send([...parts, { head: "Content-Type: text/plain", content: extra }]),
    body(`${raw.slice(0, -last.length)}--${BOUNDARY}\r\n${extra}Z\r\n${last}`),
    body(`${raw.slice(0, -last.length)}--${BOUNDARY}\r\n${extra}\r\n${last}`),
    send([...parts, { head: `Content-Disposition: form-data; name=":${name}"`, content: "a" }]),
  );
  // A part that names no item, for each way a part can lack a name: the reading refuses the body whatever the other parts hold.
  for (const head of ['Content-Disposition: attachment; name="apitool_x"', "Content-Disposition: form-data", "Content-Disposition: form-data; apitool=x", 'Content-Disposition: form-data; name="apitool_x', 'Content-Disposition: form-data; name=apitool_x"']) {
    out.push(send([...parts, { head, content: "a" }]));
  }
  // Content that is no UTF-8 text, in each part of text.
  for (const part of parts) {
    if (!isFile(part)) out.push(send(parts.map((other) => (other === part ? { head: part.head, content: "ÿ" } : other))));
  }
  for (const content of ["", `${chosen.content}\r\n`, `${chosen.content}\r\n--`, `a--${BOUNDARY}`, "ÿ", toBytes("aé"), toBytes("﻿a"), "abc", '"1"', "1", "a\r\n\r\na"]) {
    out.push(swapped({ head: chosen.head, content }));
  }

  out.push(...typedPartCases(spec, parts, send));

  // Parts of other names, which the reading leaves out, and a second part of each item.
  out.push(send([...parts, { head: partHead("apitool_x"), content: "ÿ" }]), send([{ head: partHead(""), content: "a" }, ...parts]));
  const recased = [asciiUpper(name), asciiLower(name)].find((other) => other !== name);
  if (recased !== undefined) out.push(swapped({ head: chosen.head.replace(quoted, `name="${recased}"`), content: chosen.content }));
  for (const part of parts) {
    if (parts.find((other) => other.head === part.head) === part) out.push(send([...parts, part]));
  }
  // A part beside the others whose name is one quote, and a boundary of one quote.
  out.push(send([...parts, { head: 'Content-Disposition: form-data; name="', content: "a" }]));
  const marked = structuredClone(whole);
  putBytes(marked, multipartBody(parts, '"'));
  marked.header[CONTENT_TYPE] = `${MULTIPART_TYPE}; boundary="`;
  out.push(marked);
  // Each file with a content of text, so that the body is text.
  const texts = send(parts.map((part) => (isFile(part) ? { head: part.head, content: "a" } : part)));
  out.push(texts);
  return out;
}

/** The header of the content type: its name and its type without regard to case, the parameters around the boundary, and texts without a boundary of the body. */
function contentTypeCases(spec: Spec, whole: WireRequest, parts: Part[]): WireRequest[] {
  const out: WireRequest[] = [];
  const typed = (text: string | undefined, name = CONTENT_TYPE): WireRequest => {
    const request = structuredClone(whole);
    delete request.header[CONTENT_TYPE];
    if (text !== undefined) request.header[name] = text;
    return request;
  };
  out.push(typed(`${MULTIPART_TYPE}; boundary=${BOUNDARY}`, asciiLower(CONTENT_TYPE)), typed(undefined));
  const crowded = structuredClone(whole);
  crowded.header = { [unusedName(spec, "header", "X-Apitool-Unknown")]: "abc", ...crowded.header };
  out.push(crowded);
  for (const text of [
    `Multipart/Form-Data; Boundary=${BOUNDARY}`,
    `${MULTIPART_TYPE}; boundary="${BOUNDARY}"`,
    `${MULTIPART_TYPE};charset=utf-8;boundary=${BOUNDARY} ; apitool=x`,
    `${MULTIPART_TYPE} ;\tboundary=${BOUNDARY}`,
    MULTIPART_TYPE,
    `${MULTIPART_TYPE}; boundary=`,
    `${MULTIPART_TYPE}; boundary=""`,
    `${MULTIPART_TYPE}; boundary="`,
    `${MULTIPART_TYPE}; xboundary=${BOUNDARY}`,
    `${MULTIPART_TYPE}x; boundary=${BOUNDARY}`,
    `application/json; boundary=${BOUNDARY}`,
    `${MULTIPART_TYPE}; boundary=${BOUNDARY.slice(0, -1)}`,
    `${MULTIPART_TYPE}; boundary=${BOUNDARY}x`,
    `  \t ${MULTIPART_TYPE} \t ;  \t boundary=${BOUNDARY} \t  `,
    // A vertical tab or a letter at an end of a piece of the value.
    `${MULTIPART_TYPE};\u000bboundary=${BOUNDARY}`,
    `X${MULTIPART_TYPE}; boundary=${BOUNDARY}`,
    `${MULTIPART_TYPE}; Xboundary=${BOUNDARY}`,
    `${MULTIPART_TYPE}; boundary=${BOUNDARY}X`,
  ]) {
    out.push(typed(text));
  }
  // A header of the name of the content type with another letter at the end is no content type, and a header text with another letter at the end of the type or of the parameter holds no boundary.
  out.push(typed(`${MULTIPART_TYPE}; boundary=${BOUNDARY}`, `${CONTENT_TYPE.slice(0, -1)}f`));
  for (const text of [`${MULTIPART_TYPE.slice(0, -1)}b; boundary=${BOUNDARY}`, `${MULTIPART_TYPE}; boundarx=${BOUNDARY}`, `MULTIPART/FORM-DATA; BOUNDARY=${BOUNDARY}`, `${MULTIPART_TYPE}; boundary=; boundary=${BOUNDARY}`]) {
    out.push(typed(text));
  }
  // A body of an empty boundary under a header that names no boundary reads as no body.
  for (const text of [undefined, "application/json", MULTIPART_TYPE]) {
    const request = typed(text);
    putBytes(request, multipartBody(parts, ""));
    out.push(request);
  }
  // Boundaries with quotes and spaces: the quotes come off a boundary that starts and ends with one, and the boundary is empty only if its text is.
  for (const [text, boundary] of [['"a b"', "a b"], ['x"', 'x"'], ['"x', '"x'], ['""', '""'], ["", ""], ['x"y"', 'x"y"'], ['"a"b', '"a"b']] as const) {
    const request = structuredClone(whole);
    putBytes(request, multipartBody(parts, boundary));
    request.header[CONTENT_TYPE] = `${MULTIPART_TYPE}; boundary=${text}`;
    out.push(request);
  }
  return out;
}

function boundaryLines(raw: string, last: string): string[] {
  return [
    `apitool\r\n${raw}`,
    `apitool${raw}`,
    `${raw}apitool`,
    raw.slice(0, -2),
    raw.slice(0, -last.length),
    `${raw.slice(0, -last.length)}--${BOUNDARY}\r\n`,
    raw.replaceAll("\r\n", "\n"),
    raw.replace(`--${BOUNDARY}\r\n`, `--${BOUNDARY} \r\n`),
    // Two characters in place of the line end after the boundary line.
    raw.replace(`--${BOUNDARY}\r\n`, `--${BOUNDARY}xx`),
  ];
}

function headVariants(lines: string[], value: string, quoted: string, name: string): string[][] {
  const line = lines[0] as string;
  return [
    [`content-disposition: ${value}`, ...lines.slice(1)],
    [`CONTENT-DISPOSITION:${value.replaceAll("; ", ";")}`, ...lines.slice(1)],
    [`Content-Disposition:\t${value.replaceAll("; ", " ;\t")} `, ...lines.slice(1)],
    ["Content-Type: text/plain", line],
    [line, "X-Apitool: x"],
    ["apitool", line],
    [`Content-Disposition: Form-Data; ${quoted}`],
    [`Content-Disposition: form-data; filename="apitool"; ${quoted}`],
    [`Content-Disposition: form-data; ${quoted}; filename="apitool"`],
    [`X-Content-Disposition: form-data; name="apitool_x"`, line],
    [`Content-Disposition: form-data; name="apitool_x"`, line],
    [`Content-Disposition: attachment; ${quoted}`],
    [`Content-Disposition: \t form-data \t ;  \t ${quoted} \t  `],
    [`Content-Disposition:\u000bform-data; ${quoted}`],
    [`Content-Disposition: Xform-data; ${quoted}`],
    [`Content-Disposition: form-dataX; ${quoted}`],
    [`Content-Disposition: form-data;\u000b${quoted}`],
    [`Content-Disposition: form-data; X${quoted}`],
    [`Content-Disposition: form-data; ${quoted}X`],
    ["Content-Disposition", line],
    [`Content-Disposition: form-data; name="${name}x`],
    [`Content-Disposition: form-data; name=x${name}"`],
    ["Content-Disposition: form-data"],
    [`Content-Disposition: form-data; name=${name}`],
    [`Content-Disposition: form-data; name="${name}`],
    ['Content-Disposition: form-data; name="'],
    [`Content-Disposition: form-data; NAME="${name}"`],
    [`Content-Disposition: form-data; x${quoted}`],
    ['Content-Disposition: form-data; name="ÿ"'],
    ["Content-Type: text/plain"],
    [`Content-Dispositiom: ${value}`],
    [`Content-Disposition: form-datb; ${quoted}`],
    [`CONTENT-DISPOSITION: FORM-DATA; ${quoted}`],
    [""],
  ];
}

function typedPartCases(spec: Spec, parts: Part[], send: (parts: Part[]) => WireRequest): WireRequest[] {
  const out: WireRequest[] = [];
  // A text that is no JSON in the part of an item of another type than string.
  const typedPart = parts.find((part) => {
    const item = spec.items.find((candidate) => candidate.location === "body" && candidate.name === partName(part.head));
    return item !== undefined && partSchema(item).type !== "string";
  });
  if (typedPart) {
    out.push(send(parts.map((other) => (other === typedPart ? { head: other.head, content: "abc" } : other))));
    // A second empty line, inside the content of the part.
    out.push(send(parts.map((other) => (other === typedPart ? { head: other.head, content: `${other.content}\r\n\r\n${other.content}` } : other))));
  }

  // A constant that JSON lacks, in a key of an object part that the schema leaves out.
  const objectPart = parts.find((part) => {
    const item = spec.items.find((candidate) => candidate.location === "body" && candidate.name === partName(part.head));
    return item !== undefined && partSchema(item).type === "object" && part.content.startsWith("{");
  });
  if (objectPart) {
    const rest = objectPart.content.slice(1);
    const content = `{"apitool_extra":NaN${rest.trimStart().startsWith("}") ? "" : ","}${rest}`;
    out.push(send(parts.map((other) => (other === objectPart ? { head: other.head, content } : other))));
  }
  return out;
}
