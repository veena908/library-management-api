// books.js - Library books API using only the built-in http module
// Run: node books.js   (default port 3000)
const http = require('http');

const PORT = Number(process.env.PORT) || 3000;
const BASE = '/api/v1/books';

// ---- 1. Fake database ----
const categories = [
  { id: 1, name: 'Technology' },
  { id: 2, name: 'Fiction' }
];
const books = [
  { id: 1, title: 'Clean Architecture', author: 'Robert C. Martin', isbn: '9780134494166', categoryId: 1, totalCopies: 2, availableCopies: 2 },
  { id: 2, title: 'The C Programming Language', author: 'Brian Kernighan, Dennis Ritchie', isbn: '9780131103627', categoryId: 1, totalCopies: 1, availableCopies: 0 }
];
let nextId = 3;

const TOKENS = {
  'token-librarian': { user: 'librarian', role: 'librarian' },
  'token-member': { user: 'ravi', role: 'member' }
};

// ---- 2. Helpers ----
function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}
function sendError(res, status, code, message, details, headers) {
  send(res, status, { error: { code, message, ...(details && { details }) } }, headers);
}

// Replace categoryId with the category object in responses
function toResponse({ categoryId, totalCopies, availableCopies, ...book }) {
  return { ...book, category: categories.find(c => c.id === categoryId), totalCopies, availableCopies };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    if (!(req.headers['content-type'] || '').includes('application/json')) {
      return reject({ status: 415, code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Content-Type must be application/json' });
    }
    req.setEncoding('utf8');
    let raw = '';
    req.on('data', chunk => {
      if (raw.length > 1_000_000) return; // already too large: discard the rest
      raw += chunk;
      if (raw.length > 1_000_000) reject({ status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Body too large' });
    });
    req.on('end', () => {
      try { resolve(JSON.parse(raw)); }
      catch { reject({ status: 400, code: 'INVALID_JSON', message: 'Request body is not valid JSON' }); }
    });
    req.on('error', reject);
  });
}

function authenticate(req) {
  const header = req.headers['authorization'] || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return Object.hasOwn(TOKENS, token) ? TOKENS[token] : null;
}

const isText = v => typeof v === 'string' && v.trim() !== '';
const normaliseIsbn = v => v.replace(/[-\s]/g, '');

function validateBook(body) {
  const rules = {
    title: isText,
    author: isText,
    isbn: v => typeof v === 'string' && /^(\d{9}[\dX]|\d{13})$/.test(normaliseIsbn(v)),
    categoryId: v => categories.some(c => c.id === v),
    totalCopies: v => Number.isInteger(v) && v > 0
  };
  const errors = [];
  for (const [field, ok] of Object.entries(rules)) {
    if (body[field] === undefined) errors.push({ field, message: `${field} is required` });
    else if (!ok(body[field])) errors.push({ field, message: `${field} is invalid` });
  }
  return errors;
}

// ---- 3. Handlers ----
function listBooks(url, res) {
  const params = url.searchParams;
  const errors = [];

  const readPositive = (field, fallback) => {
    const value = params.get(field);
    if (value === null) return fallback;
    if (/^[1-9]\d*$/.test(value)) return Number(value);
    errors.push({ field, message: `${field} must be a positive whole number` });
    return fallback;
  };
  const page = readPositive('page', 1);
  const limit = Math.min(50, readPositive('limit', 10));

  const available = params.get('available');
  if (available !== null && available !== 'true' && available !== 'false') {
    errors.push({ field: 'available', message: 'available must be true or false' });
  }
  if (errors.length) return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid query parameters', errors);

  let result = books;
  const q = params.get('q');
  if (q) result = result.filter(b => b.title.toLowerCase().includes(q.toLowerCase()));

  const category = params.get('category');
  if (category) {
    const match = categories.find(c => c.name.toLowerCase() === category.toLowerCase());
    result = result.filter(b => b.categoryId === match?.id);
  }
  if (available !== null) result = result.filter(b => (b.availableCopies > 0) === (available === 'true'));

  const total = result.length;
  const data = result.slice((page - 1) * limit, page * limit).map(toResponse);
  send(res, 200, { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
}

function getBook(id, res) {
  const book = books.find(b => b.id === id);
  if (!book) return sendError(res, 404, 'NOT_FOUND', `Book ${id} not found`);
  send(res, 200, { data: toResponse(book) });
}

async function createBook(req, res) {
  const body = await readJsonBody(req);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Request body must be a JSON object');
  }
  const errors = validateBook(body);
  if (errors.length) return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid book data', errors);

  const isbn = normaliseIsbn(body.isbn);
  if (books.some(b => b.isbn === isbn)) {
    return sendError(res, 409, 'ISBN_EXISTS', 'A book with this ISBN already exists');
  }
  const book = {
    id: nextId++,
    title: body.title.trim(),
    author: body.author.trim(),
    isbn,
    categoryId: body.categoryId,
    totalCopies: body.totalCopies,
    availableCopies: body.totalCopies
  };
  books.push(book);
  send(res, 201, { data: toResponse(book) }, { Location: `${BASE}/${book.id}` });
}

// ---- 4. Router ----
const server = http.createServer(async (req, res) => {
  console.log(`${new Date().toISOString()}  ${req.method} ${req.url}`);
  try {
    const url = new URL(req.url, 'http://localhost');
    const match = url.pathname.match(/^\/api\/v1\/books(?:\/(\d+))?\/?$/);
    if (!match) return sendError(res, 404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${url.pathname}`);
    const id = match[1] ? Number(match[1]) : null;

    // This bonus implements only GET and POST
    const allowed = id === null ? ['GET', 'POST'] : ['GET'];
    if (!allowed.includes(req.method)) {
      return sendError(res, 405, 'METHOD_NOT_ALLOWED', `${req.method} is not allowed on this URL`, undefined, { Allow: allowed.join(', ') });
    }

    if (req.method === 'GET') return id === null ? listBooks(url, res) : getBook(id, res);

    const user = authenticate(req);
    if (!user) return sendError(res, 401, 'UNAUTHENTICATED', 'Please log in with a valid token', undefined, { 'WWW-Authenticate': 'Bearer' });
    if (user.role !== 'librarian') return sendError(res, 403, 'FORBIDDEN', 'Only librarians can add books');
    await createBook(req, res);
  } catch (err) {
    if (err.status) return sendError(res, err.status, err.code, err.message);
    console.error(err);
    sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong on our side');
  }
});

server.listen(PORT, () => console.log(`Library API running at http://localhost:${PORT}${BASE}`));
