# AWS EC2 and Cloudflare Tunnel

This guide deploys the combined app image on one EC2 host and publishes it through Cloudflare Tunnel. The container listens on port 8080 and runs as a non-root user.

## 1. Launch the host

1. Create an Ubuntu 24.04 EC2 instance.
2. Allow SSH from your IP only. Do not open 8080 to the public internet if you use the tunnel.
3. Install Docker and the Compose plugin.

## 2. Build and run

```bash
git clone <repo-url>
cd conversational-data-analyst
git rev-parse HEAD
export COMMIT_SHA=$(git rev-parse HEAD)
docker compose -f deploy/docker-compose.prod.yml up --build -d
curl -s http://127.0.0.1:8080/api/version
```

`restart: unless-stopped` brings the container back after a reboot.

## 3. Cloudflare Tunnel

1. Install `cloudflared` on the instance.
2. Create a tunnel and route a hostname to `http://127.0.0.1:8080`.
3. Optionally put Cloudflare Access in front of the hostname.
4. If you do not use Access, set `ACCESS_CODE` and send it as `x-access-code`.

## 4. Live providers

Set `AI_PROVIDERS=groq,openrouter` and the matching keys in the compose environment. `/api/health` reports configured providers separately from providers that actually have keys.

## 5. Checks

- `GET /api/health`
- `GET /api/version` returns the commit SHA passed as `COMMIT_SHA`
- Ask one seeded question and confirm the table matches the database
