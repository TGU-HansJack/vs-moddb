# frozen_string_literal: true

# name: discourse-vs-moddb
# about: Render Vintage Story mod cards under first post and proxy ModDB API via same-origin endpoints.
# version: 0.1.0
# authors: HansJack

enabled_site_setting :vs_moddb_enabled

register_asset "stylesheets/common/vs-mod-cards.scss"

after_initialize do
  module ::VsModdb
    PLUGIN_NAME = "discourse-vs-moddb"
  end

  require_relative "lib/vs_moddb/engine"
  require_relative "app/controllers/vs_moddb/proxy_controller"

  Discourse::Application.routes.append do
    mount ::VsModdb::Engine, at: "/vs-moddb"
  end
end
