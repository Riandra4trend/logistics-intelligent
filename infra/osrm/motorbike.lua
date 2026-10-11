-- Motorbike profile for Indonesian cities, derived from OSRM's stock car.lua (v5.27).
-- Copy next to car.lua (osrm-backend profiles directory) — infra/osrm/prepare.sh does this.
--
-- Differences from car:
--   * access hierarchy uses motorcycle → motor_vehicle → vehicle → access
--   * toll roads (highway=motorway) are not routable: motorbikes are banned from most Indonesian toll roads
--   * narrow roads / alleys ("gang") mapped as service, track, path or footway are routable at low speed
--   * lower turn penalty, small vehicle dimensions (width/height restrictions rarely apply)
-- Validate with: osrm-extract -p motorbike.lua <region>.osm.pbf

api_version = 4

local car = require("car")

function setup()
  local profile = car.setup()
  profile.properties.weight_name = "routability"
  profile.access_tags_hierarchy = Sequence { "motorcycle", "motor_vehicle", "vehicle", "access" }
  profile.restrictions = Sequence { "motorcycle", "motor_vehicle", "vehicle" }
  profile.vehicle_height = 1.5
  profile.vehicle_width = 0.9
  profile.vehicle_length = 2.1
  profile.vehicle_weight = 250
  profile.turn_penalty = 4
  profile.side_road_multiplier = 0.9
  profile.excludable = Sequence { Set { "ferry" } }
  profile.speeds = Sequence {
    highway = {
      -- motorway / motorway_link intentionally absent (toll roads)
      trunk          = 55,
      trunk_link     = 35,
      primary        = 45,
      primary_link   = 30,
      secondary      = 40,
      secondary_link = 25,
      tertiary       = 35,
      tertiary_link  = 20,
      unclassified   = 25,
      residential    = 22,
      living_street  = 12,
      service        = 15,
      track          = 12,
      path           = 10,
      footway        = 8,
    }
  }
  return profile
end

return {
  setup = setup,
  process_way = car.process_way,
  process_node = car.process_node,
  process_turn = car.process_turn,
}
