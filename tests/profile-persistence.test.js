const assert = require("assert");
const fs = require("fs");

const userController = fs.readFileSync("server/src/controllers/user.js", "utf8");
const userRoutes = fs.readFileSync("server/src/routes/user.js", "utf8");
const authController = fs.readFileSync("server/src/controllers/auth.js", "utf8");
const profilePage = fs.readFileSync("pages/profile/profile.js", "utf8");

// Backend controller exports update function
assert.ok(userController.includes("update,") || userController.includes("update\n"), "user controller should export update");
assert.ok(userController.includes("async function update("), "user controller should have update function");
assert.ok(userController.includes("avatarUrl !== undefined") || userController.includes("avatar_url ="), "update should map avatarUrl to avatar_url");
assert.ok(userController.includes("nickname !== undefined") || userController.includes("updates.nickname"), "update should accept nickname");

// Backend routes has PUT /profile
assert.ok(userRoutes.includes("router.put('/profile'"), "routes should register PUT /profile");

// Auth controller updates existing user profile
assert.ok(authController.includes("profileUpdates"), "auth login should build profileUpdates for existing user");
assert.ok(authController.includes(".update(profileUpdates)"), "auth login should update existing user profile");

// Frontend sends PUT request on avatar change
assert.ok(profilePage.includes('method: "PUT", data: { avatarUrl }'), "profile page should PUT avatarUrl to backend");

// Frontend sends PUT request on nickname change
assert.ok(profilePage.includes('method: "PUT", data: { nickname: nickName }'), "profile page should PUT nickname to backend");

// Frontend fetchStats syncs userInfo from backend
assert.ok(profilePage.includes("backendUserInfo"), "fetchStats should construct userInfo from backend data");
assert.ok(profilePage.includes('wx.setStorageSync("userInfo", backendUserInfo)'), "fetchStats should persist backend userInfo to storage");

console.log("profile persistence checks ok");
