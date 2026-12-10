"""Headless Unreal Editor Python generator for /Game/Maps/RealityEngineMain."""
import unreal


def main():
    map_path = "/Game/Maps/RealityEngineMain"
    if unreal.EditorAssetLibrary.does_asset_exist(map_path):
        unreal.log(f"Reality Engine: Using existing {map_path}")
        return
    ls = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    unreal.EditorAssetLibrary.make_directory("/Game/Maps")
    if not ls.new_level(map_path):
        raise RuntimeError(f"Could not create {map_path}")
    acs = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    sun = acs.spawn_actor_from_class(unreal.DirectionalLight, unreal.Vector(0, 0, 500), unreal.Rotator(-45, 35, 0))
    sun.set_actor_label("Sun")
    sunlight = sun.get_component_by_class(unreal.DirectionalLightComponent)
    sunlight.set_mobility(unreal.ComponentMobility.MOVABLE)
    sunlight.set_editor_property("atmosphere_sun_light", True)
    sunlight.set_editor_property("intensity", 40_000.0)
    acs.spawn_actor_from_class(unreal.SkyAtmosphere, unreal.Vector(0, 0, 0))
    sky = acs.spawn_actor_from_class(unreal.SkyLight, unreal.Vector(0, 0, 300))
    sky_light = sky.get_component_by_class(unreal.SkyLightComponent)
    sky_light.set_mobility(unreal.ComponentMobility.MOVABLE)
    sky_light.set_editor_property("real_time_capture", True)
    acs.spawn_actor_from_class(unreal.PlayerStart, unreal.Vector(-1500, 0, 110))
    if not ls.save_current_level():
        raise RuntimeError(f"Could not save {map_path}")
    unreal.log(f"Reality Engine: Generated {map_path}")


if __name__ == "__main__":
    main()
