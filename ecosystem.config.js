const path = require("path");
const { version } = require("./package.json");

const PORT = process.env.PORT || 3011;

module.exports = {
  apps: [
    {
      name: "vision-llm-v2",
      cwd: __dirname,
      script: "node_modules/next/dist/bin/next",
      args: `start -p ${PORT}`,
      env: {
        NODE_ENV: "production",
        PORT,
        APP_VERSION: version,
      },
    },
  ],
};
