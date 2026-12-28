const fs = require('fs');
const path = require('path');

const write = (file, content) => fs.writeFileSync(path.join(__dirname, file), content);

write('simple-if.js', `function test(a, b) {
  if (a && b) {
    return true;
  }
  return false;
}`);

write('switch-statement.js', `function handleEvent(event) {
  switch (event.type) {
    case 'start':
      break;
    case 'stop':
      break;
    default:
      break;
  }
}`);

write('optional-chaining.js', `function getUserName(user) {
  return user?.profile?.name || 'Guest';
}`);

write('express-async-wrapper.js', `const asyncHandler = require('express-async-handler');

exports.getData = asyncHandler(async (req, res) => {
  const data = await db.find();
  res.json(data);
});

exports.postData = catchAsync(async (req, res, next) => {
  await db.save();
  res.send('ok');
});`);

write('typescript-functions.ts', `export const typedFunction = (x: number): string => {
  if (x > 0) return 'positive';
  return 'negative';
};`);

write('duplicate-requires.js', `const fs = require('fs');
const path = require('path');
const { readFileSync } = require('fs');
import { something } from 'path';`);

write('exact-clones.js', `function calculateTax(amount) {
  let tax = amount * 0.2;
  if (tax > 100) tax = 100;
  return tax;
}

function computeTax(amount) {
  let tax = amount * 0.2;
  if (tax > 100) tax = 100;
  return tax;
}`);

write('near-duplicates.js', `function calculateTax(amount) {
  let tax = amount * 0.2;
  if (tax > 100) tax = 100;
  return tax;
}

function calculateDiscount(price) {
  let discount = price * 0.1;
  if (discount > 50) discount = 50;
  return discount;
}`);
