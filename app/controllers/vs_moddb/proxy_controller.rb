# frozen_string_literal: true

require "cgi"
require "digest"
require "excon"
require "json"

class ::VsModdb::ProxyController < ::ApplicationController
  class UpstreamHttpError < StandardError
    attr_reader :status

    def initialize(status)
      @status = status
      super("upstream returned status=#{status}")
    end
  end

  skip_before_action :check_xhr
  skip_before_action :redirect_to_login_if_required
  before_action :ensure_enabled

  UPSTREAM_BASE = "https://mods.vintagestory.at".freeze

  def mod
    identifier = params.require(:identifier).to_s.strip
    raise Discourse::InvalidParameters.new(:identifier) if identifier.blank?

    payload = cache_fetch("mod:#{identifier.downcase}") do
      fetch_json("/api/mod/#{CGI.escape(identifier)}")
    end

    render_json_dump(payload)
  rescue StandardError => e
    render_failure(e)
  end

  def mods
    query = request.query_string.to_s
    path = "/api/mods"
    path = "#{path}?#{query}" if query.present?

    query_key = query.present? ? Digest::SHA256.hexdigest(query) : "all"
    payload = cache_fetch("mods:#{query_key}") { fetch_json(path) }

    render_json_dump(payload)
  rescue StandardError => e
    render_failure(e)
  end

  def authors
    payload = cache_fetch("authors") { fetch_json("/api/authors") }
    render_json_dump(payload)
  rescue StandardError => e
    render_failure(e)
  end

  def gameversions
    payload = cache_fetch("gameversions") { fetch_json("/api/gameversions") }
    render_json_dump(payload)
  rescue StandardError => e
    render_failure(e)
  end

  def tags
    payload = cache_fetch("tags") { fetch_json("/api/tags") }
    render_json_dump(payload)
  rescue StandardError => e
    render_failure(e)
  end

  private

  def ensure_enabled
    raise Discourse::NotFound unless SiteSetting.vs_moddb_enabled
  end

  def cache_fetch(key, &block)
    ttl = [SiteSetting.vs_moddb_cache_minutes.to_i, 1].max.minutes
    Rails.cache.fetch("vs_moddb:#{key}", expires_in: ttl, &block)
  end

  def fetch_json(path)
    timeout_seconds = [SiteSetting.vs_moddb_http_timeout_seconds.to_i, 1].max
    response = Excon.get(
      "#{UPSTREAM_BASE}#{path}",
      connect_timeout: timeout_seconds,
      read_timeout: timeout_seconds,
      write_timeout: timeout_seconds,
      idempotent: true,
      retry_limit: 1,
      headers: {
        "Accept" => "application/json",
        "User-Agent" => "#{VsModdb::PLUGIN_NAME}/#{Discourse::VERSION::STRING}"
      }
    )

    raise Discourse::NotFound if response.status == 404

    raise UpstreamHttpError, response.status unless response.status == 200

    JSON.parse(response.body)
  end

  def render_failure(error)
    case error
    when Discourse::NotFound
      render_json_error("Not found", status: 404)
    when ActionController::ParameterMissing, Discourse::InvalidParameters
      render_json_error(error.message, status: 400)
    when UpstreamHttpError
      Rails.logger.warn("#{VsModdb::PLUGIN_NAME} upstream status=#{error.status}")
      render_json_error(error.message, status: 502)
    when Excon::Error::Timeout, Excon::Error::Socket, Excon::Error::ConnectionError
      Rails.logger.warn("#{VsModdb::PLUGIN_NAME} timeout: #{error.class}: #{error.message}")
      render_json_error("Upstream timeout", status: 504)
    when JSON::ParserError
      Rails.logger.warn("#{VsModdb::PLUGIN_NAME} invalid upstream JSON: #{error.message}")
      render_json_error("Invalid upstream response", status: 502)
    else
      Rails.logger.warn("#{VsModdb::PLUGIN_NAME} proxy error: #{error.class}: #{error.message}")
      render_json_error("Upstream request failed", status: 502)
    end
  end
end
