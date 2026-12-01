// Generate Postman Collection v2.1 & Environment dari OpenAPI spec Fastify (@fastify/swagger)
process.env.AUTO_MIGRATE = 'false';

import fs from 'node:fs';
import path from 'node:path';

const { buildApp } = await import('../src/app.js');

const EXAMPLE_OVERRIDES = {
  username: 'admin',
  password: 'Admin12345!',
  current_password: 'Admin12345!',
  new_password: 'Admin12345!',
  email: 'admin@tanova.local',
  name: 'Tanova Sample',
  role: 'operator',
  mode: 'manual',
  state: 'on',
  duration: 10,
  metric: 'ph',
  operator: '<',
  threshold: 5.5,
  severity: 'warning',
  cooldown_minutes: 15,
  ssid: 'Tanova-WiFi',
  tb_url: 'https://thingsboard.cloud',
  tb_username: 'tenant@thingsboard.org',
  tb_password: 'tenant-password',
  tb_device_id: '11111111-2222-3333-4444-555555555555',
  control_key: 'fan',
  tb_key: 'ph',
  type: 'ph',
  category: 'leaf_health',
  label: 'healthy',
  confidence: 0.95,
  action_status: 'done',
  ec_mode: 'all',
  ec: 1.8,
  ph_down: 5.5,
  ph_up: 6.5,
  fan_air_temp_min: 22,
  fan_air_temp_max: 30,
  fan_humidity: 80,
  peristaltic_pump_duration: 5,
  peristaltic_pump_period: 60,
  waterflow: 1.5,
  height_cm: 12.5,
  leaf_count: 8,
  send_to_device: false,
};

function sampleFromSchema(schema, propName = '', seen = new Set()) {
  if (!schema || typeof schema !== 'object') return null;
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;
  if (propName && EXAMPLE_OVERRIDES[propName] !== undefined) return EXAMPLE_OVERRIDES[propName];
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];

  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') || schema.type[0] : schema.type;
  if (type === 'object' || schema.properties) {
    if (seen.has(schema)) return {};
    seen.add(schema);
    const out = {};
    for (const [key, prop] of Object.entries(schema.properties || {})) {
      out[key] = sampleFromSchema(prop, key, seen);
    }
    return out;
  }
  if (type === 'array') {
    const item = sampleFromSchema(schema.items || {}, '', seen);
    return item === null ? [] : [item];
  }
  if (type === 'integer' || type === 'number') return schema.minimum ?? 1;
  if (type === 'boolean') return true;
  if (type === 'string') {
    if (schema.format === 'email') return 'admin@tanova.local';
    if (schema.format === 'date-time') return new Date().toISOString();
    return propName ? `sample_${propName}` : 'sample';
  }
  return null;
}

function pathVarFor(routePath, paramName) {
  if (paramName !== 'id') return `{{${paramName}}}`;
  if (routePath.includes('/greenhouses')) return '{{greenhouse_id}}';
  if (routePath.includes('/devices')) return '{{device_id}}';
  if (routePath.includes('/sensors')) return '{{sensor_id}}';
  if (routePath.includes('/actuators')) return '{{actuator_id}}';
  if (routePath.includes('/users')) return '{{user_id}}';
  if (routePath.includes('/alerts/rules')) return '{{rule_id}}';
  if (routePath.includes('/alerts/notifications')) return '{{notification_id}}';
  if (routePath.includes('/ai/diagnoses')) return '{{diagnosis_id}}';
  return '{{id}}';
}

function testScriptFor(method, routePath) {
  const lines = [
    'pm.test("Status bukan server error (5xx)", function () {',
    '  pm.expect(pm.response.code).to.be.below(500);',
    '});',
  ];

  if (method === 'POST' && routePath === '/auth/login') {
    lines.push(
      'if (pm.response.code === 200) {',
      '  const res = pm.response.json();',
      '  if (res.access_token) pm.environment.set("access_token", res.access_token);',
      '  if (res.refresh_token) pm.environment.set("refresh_token", res.refresh_token);',
      '  if (res.api_key) pm.environment.set("api_key", res.api_key);',
      '}',
    );
  } else if (method === 'POST' && routePath === '/auth/refresh') {
    lines.push(
      'if (pm.response.code === 200) {',
      '  const res = pm.response.json();',
      '  if (res.access_token) pm.environment.set("access_token", res.access_token);',
      '  if (res.refresh_token) pm.environment.set("refresh_token", res.refresh_token);',
      '}',
    );
  } else if (method === 'POST' && routePath === '/greenhouses') {
    lines.push('if (pm.response.code === 201) pm.environment.set("greenhouse_id", pm.response.json().id);');
  } else if (method === 'POST' && routePath === '/devices') {
    lines.push('if (pm.response.code === 201) pm.environment.set("device_id", pm.response.json().id);');
  } else if (method === 'POST' && routePath === '/devices/:id/sensors') {
    lines.push('if (pm.response.code === 201) pm.environment.set("sensor_id", pm.response.json().id);');
  } else if (method === 'POST' && routePath === '/devices/:id/actuators') {
    lines.push('if (pm.response.code === 201) pm.environment.set("actuator_id", pm.response.json().id);');
  } else if (method === 'POST' && routePath === '/users') {
    lines.push('if (pm.response.code === 201) pm.environment.set("user_id", pm.response.json().id);');
  } else if (method === 'POST' && routePath === '/alerts/rules') {
    lines.push('if (pm.response.code === 201) pm.environment.set("rule_id", pm.response.json().id);');
  } else if (method === 'POST' && routePath === '/ai/diagnoses') {
    lines.push('if (pm.response.code === 201) pm.environment.set("diagnosis_id", pm.response.json().id);');
  }

  return lines;
}

function buildPostmanUrl(basePrefix, oaPath, queryParams) {
  const cleanPath = oaPath.replace(/\{([^}]+)\}/g, ':$1');
  const fullPath = `${basePrefix}${cleanPath}`.replace(/\/+/g, '/');
  const segments = fullPath.split('/').filter(Boolean);
  const variable = [];

  for (const seg of segments) {
    if (seg.startsWith(':')) {
      const name = seg.slice(1);
      variable.push({ key: name, value: pathVarFor(cleanPath, name) });
    }
  }

  const query = (queryParams || []).map((p) => ({
    key: p.name,
    value: p.schema?.default !== undefined ? String(p.schema.default) : '',
    disabled: !p.required,
    description: p.description || '',
  }));

  return {
    raw: `{{base_url}}/${segments.join('/')}`,
    host: ['{{base_url}}'],
    path: segments,
    ...(variable.length ? { variable } : {}),
    ...(query.length ? { query } : {}),
  };
}

const app = await buildApp({ logger: false, startJobs: false });
await app.ready();
const spec = app.swagger();
await app.close();

const folders = new Map();

for (const [oaPath, methods] of Object.entries(spec.paths || {})) {
  const isRootHealth = oaPath === '/health';
  const basePrefix = isRootHealth ? '' : '/api/v1';

  for (const [rawMethod, op] of Object.entries(methods)) {
    const method = rawMethod.toUpperCase();
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) continue;

    const tag = op.tags?.[0] || 'Other';
    if (!folders.has(tag)) folders.set(tag, []);

    const params = op.parameters || [];
    const queryParams = params.filter((p) => p.in === 'query');
    const cleanPath = oaPath.replace(/\{([^}]+)\}/g, ':$1');

    const headers = [];
    let body;

    if (op.requestBody?.content?.['application/json']?.schema) {
      headers.push({ key: 'Content-Type', value: 'application/json' });
      const sample = sampleFromSchema(op.requestBody.content['application/json'].schema);
      body = { mode: 'raw', raw: JSON.stringify(sample, null, 2), options: { raw: { language: 'json' } } };
    } else if (oaPath === '/ai/analyze') {
      body = {
        mode: 'formdata',
        formdata: [
          { key: 'image', type: 'file', src: '' },
          { key: 'device_id', type: 'text', value: '{{device_id}}' },
        ],
      };
    }

    const request = {
      method,
      header: headers,
      url: buildPostmanUrl(basePrefix, oaPath, queryParams),
      description: op.summary || op.description || '',
      ...(body ? { body } : {}),
    };

    // Endpoint publik tanpa Bearer token
    if (oaPath.startsWith('/auth/login') || oaPath.startsWith('/auth/refresh') || oaPath.startsWith('/auth/forgot-password') || oaPath.startsWith('/auth/reset-password') || isRootHealth) {
      request.auth = { type: 'noauth' };
    }

    folders.get(tag).push({
      name: `${method} ${cleanPath}${op.summary ? ` - ${op.summary}` : ''}`,
      event: [{ listen: 'test', script: { type: 'text/javascript', exec: testScriptFor(method, cleanPath) } }],
      request,
    });
  }
}

const collection = {
  info: {
    name: 'Tanova Backend API',
    description: 'Postman Collection untuk seluruh endpoint Tanova Backend (auto-generated dari OpenAPI Fastify). Jalankan POST /auth/login terlebih dahulu untuk mengisi access_token otomatis.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  auth: {
    type: 'bearer',
    bearer: [{ key: 'token', value: '{{access_token}}', type: 'string' }],
  },
  item: Array.from(folders.entries()).map(([name, item]) => ({ name, item })),
};

const environment = {
  name: 'Tanova Local',
  values: [
    { key: 'base_url', value: 'http://localhost:3000', enabled: true },
    { key: 'access_token', value: '', enabled: true },
    { key: 'refresh_token', value: '', enabled: true },
    { key: 'api_key', value: '', enabled: true },
    { key: 'greenhouse_id', value: '', enabled: true },
    { key: 'device_id', value: '', enabled: true },
    { key: 'sensor_id', value: '', enabled: true },
    { key: 'actuator_id', value: '', enabled: true },
    { key: 'user_id', value: '', enabled: true },
    { key: 'rule_id', value: '', enabled: true },
    { key: 'notification_id', value: '', enabled: true },
    { key: 'diagnosis_id', value: '', enabled: true },
  ],
};

const docsDir = path.resolve('docs');
fs.writeFileSync(path.join(docsDir, 'tanova-backend.postman_collection.json'), JSON.stringify(collection, null, 2));
fs.writeFileSync(path.join(docsDir, 'tanova-backend.postman_environment.json'), JSON.stringify(environment, null, 2));

const total = Array.from(folders.values()).reduce((sum, list) => sum + list.length, 0);
console.log(`Generated ${total} requests in ${folders.size} folders.`);
