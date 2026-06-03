function logUserAction(action, detail) {
  const payload = detail || {};
  console.log("[ConvertDuck UI]", action, payload);
}

module.exports = {
  logUserAction
};
