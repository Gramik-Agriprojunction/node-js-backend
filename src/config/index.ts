export const config = {
  app: {
    name: process.env.APP_NAME || "MyApp",
    port: Number(process.env.PORT) || 3000,
    env: process.env.NODE_ENV || "development",
  },
};
