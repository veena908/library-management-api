# Library Management API: Design (Backend Day 2, Section 8)

Base URL: `/api/v1`. All bodies are JSON. Dates are ISO 8601 (UTC).

## Assumptions

The business rules leave these points open, so this design decides them:

- There are two roles, `librarian` and `member`. Reading books and categories is public.
- Members borrow and reserve only for themselves. Librarians can do it for any member.
- Only a librarian records a return, because the librarian receives the physical book.
- An "active" loan is any loan not yet returned, including overdue ones. All of them count towards the limit of 3.
- A returned copy is held for the first member in the reservation queue.
- A member asking for another member's data gets `403`. (`404` is the alternative if existence must be hidden.)
- Money is in paise, so ₹5 is `500`.

## 1. Endpoint table

| # | Method | URL | Purpose (who) | Success | Errors |
|---|--------|-----|---------------|---------|--------|
| 1 | GET | `/api/v1/books` | List, search, filter books (public) | 200 | 400 |
| 2 | GET | `/api/v1/books/{id}` | One book (public) | 200 | 404 |
| 3 | POST | `/api/v1/books` | Add a book (librarian) | 201 | 400, 401, 403, 409 |
| 4 | PUT | `/api/v1/books/{id}` | Replace all book details (librarian) | 200 | 400, 401, 403, 404, 409 |
| 5 | PATCH | `/api/v1/books/{id}` | Change some fields, e.g. copies (librarian) | 200 | 400, 401, 403, 404, 409 |
| 6 | DELETE | `/api/v1/books/{id}` | Remove a book (librarian) | 204 | 401, 403, 404, 409 |
| 7 | GET | `/api/v1/categories` | List categories (public) | 200 | none |
| 8 | POST | `/api/v1/categories` | Add a category (librarian) | 201 | 400, 401, 403, 409 |
| 9 | GET | `/api/v1/members` | List members (librarian) | 200 | 400, 401, 403 |
| 10 | GET | `/api/v1/members/{id}` | One member (self or librarian) | 200 | 401, 403, 404 |
| 11 | POST | `/api/v1/members` | Add a member (librarian) | 201 | 400, 401, 403, 409 |
| 12 | PATCH | `/api/v1/members/{id}` | Update a member (librarian) | 200 | 400, 401, 403, 404, 409 |
| 13 | DELETE | `/api/v1/members/{id}` | Remove a member (librarian) | 204 | 401, 403, 404, 409 |
| 14 | POST | `/api/v1/loans` | Borrow a book (self or librarian) | 201 | 400, 401, 403, 404, 409 |
| 15 | GET | `/api/v1/loans` | List loans, `?memberId=&status=` (librarian; members see only their own) | 200 | 400, 401, 403 |
| 16 | GET | `/api/v1/loans/{id}` | One loan (self or librarian) | 200 | 401, 403, 404 |
| 17 | PATCH | `/api/v1/loans/{id}` | Return a book (librarian) | 200 | 400, 401, 403, 404, 409 |
| 18 | GET | `/api/v1/members/{id}/loans` | What a member currently holds (self or librarian) | 200 | 401, 403, 404 |
| 19 | POST | `/api/v1/reservations` | Reserve a book with no free copy (self or librarian) | 201 | 400, 401, 403, 404, 409 |
| 20 | GET | `/api/v1/reservations` | List reservations (librarian; members see only their own) | 200 | 401, 403 |
| 21 | GET | `/api/v1/books/{id}/reservations` | Queue for one book (librarian) | 200 | 401, 403, 404 |
| 22 | DELETE | `/api/v1/reservations/{id}` | Cancel a reservation (self or librarian) | 204 | 401, 403, 404 |

Any endpoint can also return `405` (wrong method, with an `Allow` header) or `500`. Endpoints with a body can return `413` or `415`.

Checks run in this order: 401, 403, 404, 400, 409.

### When 409 applies

| Endpoint | Conflict |
|----------|----------|
| Add or change a book | ISBN already exists, or total copies would drop below the number on loan |
| Delete a book | A copy is on loan |
| Add a category | Name already exists |
| Add or change a member | Email already exists |
| Delete a member | Member has unreturned books |
| Borrow | No copy available, member has 3 active loans, or already holds this book |
| Return | Loan already returned |
| Reserve | A copy is available, member already reserved it, or member already holds it |

## 2. Request and response examples

### A. Borrow a book: `POST /api/v1/loans`

```http
POST /api/v1/loans
Authorization: Bearer <member-token>
Content-Type: application/json

{ "bookId": 12, "memberId": 7 }
```

```http
HTTP/1.1 201 Created
Content-Type: application/json
Location: /api/v1/loans/301

{
  "data": {
    "id": 301,
    "bookId": 12,
    "memberId": 7,
    "issuedOn": "2026-12-13",
    "dueOn": "2026-12-27",
    "returnedOn": null,
    "status": "active"
  }
}
```

The server sets `issuedOn`, `dueOn` (14 days later) and `status`. The client cannot send them.

### B. Return a book: `PATCH /api/v1/loans/301`

Returned 3 days late, so the fine is 3 x ₹5 = ₹15.

```http
PATCH /api/v1/loans/301
Authorization: Bearer <librarian-token>
Content-Type: application/json

{ "status": "returned" }
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{
  "data": {
    "id": 301,
    "bookId": 12,
    "memberId": 7,
    "issuedOn": "2026-12-13",
    "dueOn": "2026-12-27",
    "returnedOn": "2026-12-30",
    "status": "returned",
    "overdueDays": 3,
    "finePaise": 1500
  }
}
```

### C. Add a book: `POST /api/v1/books`

```http
POST /api/v1/books
Authorization: Bearer <librarian-token>
Content-Type: application/json

{
  "title": "Clean Code",
  "author": "Robert C. Martin",
  "isbn": "9780132350884",
  "categoryId": 1,
  "totalCopies": 3
}
```

```http
HTTP/1.1 201 Created
Content-Type: application/json
Location: /api/v1/books/3

{
  "data": {
    "id": 3,
    "title": "Clean Code",
    "author": "Robert C. Martin",
    "isbn": "9780132350884",
    "category": { "id": 1, "name": "Technology" },
    "totalCopies": 3,
    "availableCopies": 3
  }
}
```

`availableCopies` is calculated by the server and is read-only.

## 3. Business-rule error examples

Every error uses the same shape: `{ error: { code, message, details } }`, with `details` optional.

### Member already has 3 active loans

```http
HTTP/1.1 409 Conflict

{
  "error": {
    "code": "LOAN_LIMIT_REACHED",
    "message": "Member 7 already has 3 active loans",
    "details": [
      { "field": "memberId", "message": "Return a book before borrowing another" }
    ]
  }
}
```

### No copies left

```http
HTTP/1.1 409 Conflict

{
  "error": {
    "code": "NO_COPIES_AVAILABLE",
    "message": "All copies of book 12 are on loan",
    "details": [
      { "field": "bookId", "message": "Reserve it with POST /api/v1/reservations" }
    ]
  }
}
```

Both are `409` rather than `400` or `404`: the request is well formed and the book and member exist, but the current state does not allow the action.

## 4. Pagination and filtering for the books list

`GET /api/v1/books?q=code&category=technology&available=true&page=1&limit=10`

| Parameter | Meaning | Default | Rule |
|-----------|---------|---------|------|
| `q` | Part of the title, ignoring case | none | |
| `category` | Category name, ignoring case | none | An unknown name gives an empty list |
| `available` | `true`: at least one free copy. `false`: none free | both | Any other value gives 400 |
| `page` | Page number | 1 | Positive whole number, else 400 |
| `limit` | Books per page | 10 | Positive whole number, else 400. Values above 50 become 50 |

Filters combine with AND. They are applied first, then pagination, so `total` counts the matches.

```json
{
  "data": [
    {
      "id": 1,
      "title": "Clean Architecture",
      "author": "Robert C. Martin",
      "isbn": "9780134494166",
      "category": { "id": 1, "name": "Technology" },
      "totalCopies": 2,
      "availableCopies": 2
    }
  ],
  "meta": { "page": 1, "limit": 10, "total": 1, "totalPages": 1 }
}
```

A page past the end returns `200` with an empty `data` array.

## 5. Versioning plan

**Style:** version in the URL path, `/api/v1/...`. It is visible, easy to test and easy to route.

**A change that forces v2:** replacing the text field `author` with a list `authors`, to support books with several writers. Old apps that read `author` would break.

```json
// GET /api/v1/books/2
{ "data": { "id": 2, "author": "Brian Kernighan, Dennis Ritchie" } }

// GET /api/v2/books/2
{ "data": { "id": 2, "authors": ["Brian Kernighan", "Dennis Ritchie"] } }
```

**Stays in v1:** adding an optional field such as `publisher`, or adding a new endpoint.

**Retiring v1:** announce the end date, send `Deprecation` and `Sunset` headers, watch usage, then return `410 Gone`.

## 6. Bonus

[books.js](books.js) implements `GET /api/v1/books`, `GET /api/v1/books/{id}` and `POST /api/v1/books` with the `http` module.

```bash
node books.js
```

Demo tokens: `token-librarian` and `token-member`. Data is held in memory and resets on restart.
