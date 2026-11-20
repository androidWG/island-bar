SCHEMA_DIR := schemas
SCHEMA_ID := org.gnome.shell.extensions.island-bar
UUID := androidwg@island-bar
BUILD_DIR := build
INSTALL_DIR := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
PACK_SOURCES := extension.js prefs.js metadata.json stylesheet.css

.PHONY: all schemas pack install uninstall clean validate

all: schemas

schemas:
	glib-compile-schemas --strict $(SCHEMA_DIR)

pack: schemas
	mkdir -p $(BUILD_DIR)
	gnome-extensions pack . --force --out-dir $(BUILD_DIR) --extra-source=lib
	zip -q $(BUILD_DIR)/$(UUID).shell-extension.zip $(SCHEMA_DIR)/gschemas.compiled

install: schemas
	rm -rf $(INSTALL_DIR)
	mkdir -p $(INSTALL_DIR)
	cp -r $(PACK_SOURCES) lib $(SCHEMA_DIR) $(INSTALL_DIR)/
	@echo "installed to $(INSTALL_DIR)"
	@echo "log out and back in (Wayland) or press Alt+F2 r (X11) to load it"

uninstall:
	rm -rf $(INSTALL_DIR)

clean:
	rm -rf $(BUILD_DIR) $(SCHEMA_DIR)/gschemas.compiled

validate: schemas
	python3 -c "import json,sys; json.load(open('metadata.json')); print('metadata.json ok')"
	@test -f extension.js || (echo "extension.js missing"; exit 1)
	@test -f $(SCHEMA_DIR)/gschemas.compiled || (echo "schema not compiled"; exit 1)
	@echo "layout ok"