const asyncHandler = require('express-async-handler');

exports.getData = asyncHandler(async (req, res) => {
  const data = await db.find();
  res.json(data);
});

exports.postData = catchAsync(async (req, res, next) => {
  await db.save();
  res.send('ok');
});