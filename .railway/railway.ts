import { defineRailway, github, project, service } from 'railway/iac';

export const partial = 'videoconf-app';

const repository = 'ZubMaksym/kpi-kursach';

export default defineRailway(ctx => {
  const gateway = service('gateway', {
    source: github(repository, { branch: 'main', rootDirectory: '/infra/gateway' }),
    build: { builder: 'DOCKERFILE' },
    healthcheck: '/api/health',
  });

  const frontend = service('frontend', {
    source: github(repository, { branch: 'main', rootDirectory: '/frontend' }),
    build: { builder: 'DOCKERFILE' },
    healthcheck: '/',
  });

  const core = service('core', {
    source: github(repository, { branch: 'main', rootDirectory: '/backend' }),
    build: { builder: 'DOCKERFILE' },
    healthcheck: '/api/health',
    healthcheckTimeout: 120,
    replicas: 1,
  });

  return project(ctx.projectName || 'videoconfpro', {
    variables: { managed: false },
    resources: [gateway, frontend, core],
  });
});
