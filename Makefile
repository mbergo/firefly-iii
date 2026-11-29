# ==============================================================================
# Firefly III (Node.js) — Makefile
# Run locally without Docker or build/run/start/stop inside a Docker container.
# All secrets and configuration are loaded from the project's `.env` file.
# ==============================================================================

SHELL := /usr/bin/env bash
.DEFAULT_GOAL := help

ENV_FILE       ?= .env
IMAGE_NAME     ?= firefly-iii-copilot
IMAGE_TAG      ?= latest
CONTAINER_NAME ?= firefly-iii-copilot
PID_FILE       ?= .firefly.pid
LOG_FILE       ?= .firefly.log

# Read PORT from .env if present (defaults to 3000)
PORT := $(shell [ -f "$(ENV_FILE)" ] && grep -E '^[[:space:]]*PORT=' "$(ENV_FILE)" | tail -n1 | cut -d'=' -f2- | tr -d '"\r ' || true)
ifeq ($(strip $(PORT)),)
PORT := 3000
endif

.PHONY: help env check-env install build lint \
        local dev local-start local-stop local-logs \
        docker-build docker-run docker-start docker-stop docker-restart docker-logs docker-status docker-clean \
        run start stop clean

help: ## Show all available commands
	@echo ""
	@echo "Firefly III (Node.js) — Local & Docker Workflow"
	@echo "==============================================="
	@echo ""
	@echo "Setup:"
	@echo "  make env             Create .env from .env.example (does not overwrite)"
	@echo "  make install         Install Node.js dependencies"
	@echo ""
	@echo "Fast Local (No Container):"
	@echo "  make local           Run locally with live reload (tsx watch)"
	@echo "  make local-start     Build and start locally in the background"
	@echo "  make local-stop      Stop the background local server"
	@echo "  make local-logs      Tail background local server logs"
	@echo "  make build           Compile TypeScript into dist/"
	@echo "  make lint            Run TypeScript type-checking"
	@echo ""
	@echo "Docker:"
	@echo "  make docker-build    Build the Docker image ($(IMAGE_NAME):$(IMAGE_TAG))"
	@echo "  make docker-run      Run in Docker foreground with --env-file $(ENV_FILE)"
	@echo "  make docker-start    Start detached Docker container on port $(PORT)"
	@echo "  make docker-stop     Stop and remove the Docker container"
	@echo "  make docker-restart  Restart the Docker container"
	@echo "  make docker-logs     Follow Docker container logs"
	@echo "  make docker-status   Show Docker container status"
	@echo "  make docker-clean    Stop container and remove Docker image"
	@echo ""
	@echo "Shortcuts:"
	@echo "  make start           Alias for make docker-start"
	@echo "  make stop            Alias for make docker-stop"
	@echo "  make run             Alias for make docker-run"
	@echo "  make clean           Remove dist/, PID, and local log files"
	@echo ""

# ------------------------------------------------------------------------------
# Setup & Environment
# ------------------------------------------------------------------------------
env: ## Create .env from .env.example if it does not exist
	@if [ -f "$(ENV_FILE)" ]; then \
		echo "-> $(ENV_FILE) already exists (keeping your current values)."; \
	else \
		cp .env.example "$(ENV_FILE)"; \
		echo "-> Created $(ENV_FILE) from .env.example. Add your API keys before starting."; \
	fi

check-env:
	@if [ ! -f "$(ENV_FILE)" ]; then \
		echo "Error: $(ENV_FILE) not found. Run 'make env' and configure your secrets first."; \
		exit 1; \
	fi

install: ## Install npm dependencies
	npm install

build: ## Compile TypeScript to dist/
	npm run build

lint: ## Run TypeScript type check
	npm run lint

# ------------------------------------------------------------------------------
# Fast Local Mode (No Container)
# ------------------------------------------------------------------------------
local: env ## Run locally with hot reload (loads .env automatically)
	@echo "-> Starting Firefly III locally on http://localhost:$(PORT) (Ctrl+C to stop)..."
	npm run dev

dev: local ## Alias for make local

local-start: env build ## Start compiled server locally in the background
	@if [ -f "$(PID_FILE)" ] && kill -0 $$(cat "$(PID_FILE)") 2>/dev/null; then \
		echo "-> Local server is already running (PID $$(cat "$(PID_FILE)"))."; \
		exit 0; \
	fi
	@nohup node dist/server.js > "$(LOG_FILE)" 2>&1 & echo $$! > "$(PID_FILE)"
	@sleep 1
	@if kill -0 $$(cat "$(PID_FILE)") 2>/dev/null; then \
		echo "-> Firefly III started locally on http://localhost:$(PORT) (PID $$(cat "$(PID_FILE)"))."; \
		echo "-> Logs: make local-logs | Stop: make local-stop"; \
	else \
		echo "Error: Server failed to start. Check $(LOG_FILE):"; \
		tail -n 20 "$(LOG_FILE)"; \
		rm -f "$(PID_FILE)"; \
		exit 1; \
	fi

local-stop: ## Stop the background local server
	@if [ -f "$(PID_FILE)" ]; then \
		PID=$$(cat "$(PID_FILE)"); \
		if kill -0 "$$PID" 2>/dev/null; then \
			kill "$$PID" && echo "-> Stopped local Firefly III server (PID $$PID)."; \
		else \
			echo "-> Stale PID file found (PID $$PID not running)."; \
		fi; \
		rm -f "$(PID_FILE)"; \
	else \
		echo "-> No background local server PID file found."; \
	fi

local-logs: ## Tail local background server logs
	@touch "$(LOG_FILE)"
	tail -f "$(LOG_FILE)"

# ------------------------------------------------------------------------------
# Docker Mode
# ------------------------------------------------------------------------------
docker-build: ## Build the Docker image
	docker build -t $(IMAGE_NAME):$(IMAGE_TAG) .

docker-run: check-env docker-build ## Run Docker container in foreground (Ctrl+C to stop)
	@echo "-> Running $(CONTAINER_NAME) on http://localhost:$(PORT) using $(ENV_FILE)..."
	docker run --rm -it \
		--name $(CONTAINER_NAME) \
		--env-file "$(ENV_FILE)" \
		-p $(PORT):$(PORT) \
		$(IMAGE_NAME):$(IMAGE_TAG)

docker-start: check-env ## Build (if needed) and start detached Docker container
	@if ! docker image inspect $(IMAGE_NAME):$(IMAGE_TAG) >/dev/null 2>&1; then \
		echo "-> Image $(IMAGE_NAME):$(IMAGE_TAG) not found; building..."; \
		docker build -t $(IMAGE_NAME):$(IMAGE_TAG) .; \
	fi
	@if docker ps -q --filter "name=^/$(CONTAINER_NAME)$$" | grep -q .; then \
		echo "-> Container $(CONTAINER_NAME) is already running on http://localhost:$(PORT)."; \
		exit 0; \
	fi
	@docker rm -f $(CONTAINER_NAME) >/dev/null 2>&1 || true
	docker run -d \
		--name $(CONTAINER_NAME) \
		--restart unless-stopped \
		--env-file "$(ENV_FILE)" \
		-p $(PORT):$(PORT) \
		$(IMAGE_NAME):$(IMAGE_TAG)
	@echo "-> Firefly III Docker container started on http://localhost:$(PORT)."
	@echo "-> Logs: make docker-logs | Stop: make docker-stop"

docker-stop: ## Stop and remove the Docker container
	@if docker ps -aq --filter "name=^/$(CONTAINER_NAME)$$" | grep -q .; then \
		docker stop $(CONTAINER_NAME) >/dev/null && docker rm $(CONTAINER_NAME) >/dev/null; \
		echo "-> Stopped and removed container $(CONTAINER_NAME)."; \
	else \
		echo "-> Container $(CONTAINER_NAME) is not running."; \
	fi

docker-restart: docker-stop docker-start ## Restart the Docker container

docker-logs: ## Follow Docker container logs
	docker logs -f $(CONTAINER_NAME)

docker-status: ## Show Docker container status
	docker ps -a --filter "name=^/$(CONTAINER_NAME)$$"

docker-clean: docker-stop ## Remove Docker container and image
	@if docker image inspect $(IMAGE_NAME):$(IMAGE_TAG) >/dev/null 2>&1; then \
		docker rmi $(IMAGE_NAME):$(IMAGE_TAG); \
	fi

# ------------------------------------------------------------------------------
# Convenience Aliases
# ------------------------------------------------------------------------------
run: docker-run
start: docker-start
stop: docker-stop

clean: local-stop ## Clean build artifacts and local logs
	rm -rf dist "$(LOG_FILE)" "$(PID_FILE)"
