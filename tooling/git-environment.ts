export function gitEnvironment(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  for (const name of Object.keys(environment))
    if (name.startsWith("GIT_")) delete environment[name];
  return environment;
}
