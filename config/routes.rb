# frozen_string_literal: true

VsModdb::Engine.routes.draw do
  get "/mod/:identifier" => "proxy#mod"
  get "/mods" => "proxy#mods"
  get "/authors" => "proxy#authors"
  get "/gameversions" => "proxy#gameversions"
  get "/tags" => "proxy#tags"
end
