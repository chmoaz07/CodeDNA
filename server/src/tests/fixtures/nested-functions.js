function outerFunction(a) {
  if (a > 10) {
    console.log("outer");
  }

  function innerFunction(b) {
    if (b > 5) {
      if (b < 10) {
        console.log("inner");
      }
    }
  }

  return innerFunction;
}
