import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

const config = [
  ...nextCoreWebVitals,
  {
    ignores: [".next/**", "drizzle/**", "data/**", "test-results/**", "playwright-report/**"],
  },
];

export default config;
