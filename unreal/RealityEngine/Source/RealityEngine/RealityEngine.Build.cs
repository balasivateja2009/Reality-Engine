using UnrealBuildTool;
public class RealityEngine : ModuleRules
{
    public RealityEngine(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new string[] {
            "Core", "CoreUObject", "Engine", "InputCore", "UMG", "Slate", "SlateCore",
            "ProceduralMeshComponent", "HTTP", "Json", "JsonUtilities", "PhysicsCore"
        });
    }
}
