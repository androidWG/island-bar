SCHEMA_DIR := schemas
SCHEMA_ID := org.gnome.shell.extensions.island-bar
UUID := androidwg@island-bar
BUILD_DIR := build
DIST_DIR := dist
INSTALL_DIR := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
ZIP := $(BUILD_DIR)/$(UUID).shell-extension.zip

.PHONY: build compile schemas pack install uninstall clean validate

build: compile schemas

compile: node_modules/.package-lock.json
	npm run build

node_modules/.package-lock.json: package.json
	npm install

schemas:
	glib-compile-schemas --strict $(SCHEMA_DIR)

pack: compile schemas
	rm -rf $(BUILD_DIR)/stage
	mkdir -p $(BUILD_DIR)/stage/$(SCHEMA_DIR)
	cp -r $(DIST_DIR)/. $(BUILD_DIR)/stage/
	cp metadata.json stylesheet.css $(BUILD_DIR)/stage/
	cp $(SCHEMA_DIR)/gschemas.compiled $(BUILD_DIR)/stage/$(SCHEMA_DIR)/
	rm -f $(ZIP)
	cd $(BUILD_DIR)/stage && zip -9rq ../$(UUID).shell-extension.zip .
	@echo "packed $(ZIP)"

install: compile schemas
	rm -rf $(INSTALL_DIR)
	mkdir -p $(INSTALL_DIR)/$(SCHEMA_DIR)
	cp -r $(DIST_DIR)/. $(INSTALL_DIR)/
	cp metadata.json stylesheet.css $(INSTALL_DIR)/
	cp $(SCHEMA_DIR)/gschemas.compiled $(INSTALL_DIR)/$(SCHEMA_DIR)/
	@echo "installed to $(INSTALL_DIR)"
	@echo "log out and back in (Wayland) or press Alt+F2 r (X11) to load it"

uninstall:
	rm -rf $(INSTALL_DIR)

clean:
	rm -rf $(BUILD_DIR) $(DIST_DIR) $(SCHEMA_DIR)/gschemas.compiled

validate: compile schemas
	python3 -c "import json,sys; json.load(open('metadata.json')); print('metadata.json ok')"
	@test -f $(DIST_DIR)/extension.js || (echo "dist/extension.js missing"; exit 1)
	@test -f $(DIST_DIR)/prefs.js || (echo "dist/prefs.js missing"; exit 1)
	@test -f $(SCHEMA_DIR)/gschemas.compiled || (echo "schema not compiled"; exit 1)
	@echo "layout ok"
