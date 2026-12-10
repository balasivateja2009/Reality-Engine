#include "Core/REWorldTypes.h"
#include "Misc/AutomationTest.h"

#if WITH_DEV_AUTOMATION_TESTS

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FREWorldCoordinatesTest, "RealityEngine.World.Coordinates",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::EngineFilter)

bool FREWorldCoordinatesTest::RunTest(const FString& Parameters)
{
    const FVector PointMeters(1.25, 2.5, -0.75);
    const FVector PointCm = RECoords::MetersYUpToUnrealCm(PointMeters);
    TestTrue(TEXT("Meters are converted to centimeters on the render axes"), PointCm.Equals(FVector(125, 75, 250)));
    TestTrue(TEXT("A viewport edit converts back to the original SI position"), RECoords::UnrealCmToMetersYUp(PointCm).Equals(PointMeters));

    // In the scientific frame a positive quarter-turn about Y sends +X to -Z.
    const double Half = FMath::Sqrt(0.5);
    const FQuat Rotation = RECoords::WorldWxyzToUnreal(Half, 0, Half, 0);
    TestTrue(TEXT("The corresponding Unreal rotation sends +X to +Y"), Rotation.RotateVector(FVector::ForwardVector).Equals(FVector::RightVector));
    return true;
}

#endif
