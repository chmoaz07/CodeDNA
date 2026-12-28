function calculateTax(amount) {
  let tax = amount * 0.2;
  if (tax > 100) tax = 100;
  return tax;
}

function calculateDiscount(price) {
  let discount = price * 0.1;
  if (discount > 50) discount = 50;
  return discount;
}