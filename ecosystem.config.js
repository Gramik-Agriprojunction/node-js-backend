module.exports = {
  apps: [
    {
      name: "gramik-backend",
      script: "src/index.ts",
      interpreter: "ts-node",
      node_args: "--max-old-space-size=4096",
      watch: true,                          // like nodemon
      ignore_watch: ["node_modules"],
      env: {
        NODE_ENV: "development",
        PORT: 3000,
      },
      env_production: {
        NODE_ENV: "production",
        PORT: 3000,
      },
    },
  ],
};
