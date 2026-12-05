import type { OpenedDocument } from '../../../../shared/document-api'
import ordersUpdate from '../../../../../../tests/fixtures/specs/orders.update.yaml?raw'
import usersCreate from '../../../../../../tests/fixtures/specs/users.create.yaml?raw'

export const ORDERS_UPDATE_NAME = 'orders.update.yaml'

/** The text of the 新規 page's example. */
export const USERS_CREATE_TEXT: string = usersCreate

// orders.update with five errors the form reports: path, three items and a response. A condition error cannot appear
// beside them, because apitool reads the rules only from a file whose basic information and items hold no error.
export const INVALID_TEXT = `endpoint: orders.update
method: PUT
path: orders/{order_id}
combination: 3
input:
  path:
    order_id:
      required: true
      schema: { type: string, format: uuid }
  query:
    dry_run:
      required: false
      schema: { type: boolean }
    limit:
      required: false
      schema: { type: integer, minimum: 100, maximum: 0, multipleOf: 5 }
  header:
    X-Request-Date:
      required: false
      schema: { type: string, minLength: 5, maxLength: 1 }
  body:
    code:
      required: true
      schema: { type: string, pattern: "^[A-Z]{3}-[0-9]+$" }
      examples: { valid: "ABC-1", invalid: "abc" }
    price:
      required: true
      schema: { type: number, exclusiveMinimum: 0, maximum: 1000, multipleOf: 0.01 }
    ratio:
      required: false
      schema: { type: number, minimum: 0, exclusiveMaximum: 1 }
    count:
      required: false
      schema: { type: integer, exclusiveMinimum: 0, exclusiveMaximum: 1 }
    shipped_at:
      required: false
      schema: { type: string, format: date-time }
    note:
      required: false
      schema: { type: string }
    tags:
      required: false
      schema:
        type: array
        minItems: 1
        maxItems: 3
        items: { type: string, minLength: 2, maxLength: 5 }
    address:
      required: false
      schema:
        type: object
        required: [city]
        properties:
          city: { type: string, minLength: 1 }
          zip:
            type: string
            pattern: "^[0-9]{3}-[0-9]{4}$"
            examples: { valid: "123-4567", invalid: "1234567" }
          geo:
            type: object
            required: [lat]
            properties:
              lat: { type: number, minimum: -90, maximum: 90 }
    lines:
      required: true
      schema:
        type: array
        items:
          type: object
          required: [sku]
          properties:
            sku: { type: string, enum: [A, B] }
            qty: { type: integer, minimum: 1 }
rules:
  - id: address-for-real-run
    when: { dry_run: false }
    require: [address]
    response:
      status: 409
      schema:
        type: object
        required: [message]
        properties:
          message: { type: string }
  - id: no-note-on-empty-dry-run
    when: { limit: 0, dry_run: true }
    forbid: [note, ratio]
output:
  accepted:
    status: 99
    schema:
      type: object
      required: [id, updated_at]
      properties:
        id: { type: string, format: uuid }
        updated_at: { type: string, format: date-time }
        total: { type: number, minimum: 0, multipleOf: 0.01 }
  rejected:
    status: 400
    schema:
      type: object
      required: [errors]
      properties:
        errors:
          type: array
          items:
            type: object
            required: [reason]
            properties:
              reason: { type: string }
`

/** The document a plain browser opens: the fixture orders.update, or the same spec with errors under `state=invalid`. */
export function sampleFor(query: string | URLSearchParams): OpenedDocument {
  const params = typeof query === 'string' ? new URLSearchParams(query) : query
  const content = params.get('state') === 'invalid' ? INVALID_TEXT : ordersUpdate
  return { name: ORDERS_UPDATE_NAME, path: ORDERS_UPDATE_NAME, content }
}
