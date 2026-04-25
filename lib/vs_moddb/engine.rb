# frozen_string_literal: true

module ::VsModdb
  class Engine < ::Rails::Engine
    engine_name "vs_moddb"
    isolate_namespace VsModdb
  end
end
