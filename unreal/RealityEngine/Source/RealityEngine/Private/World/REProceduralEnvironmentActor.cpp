#include "World/REProceduralEnvironmentActor.h"
#include "CollisionQueryParams.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "KismetProceduralMeshLibrary.h"

AREProceduralEnvironmentActor::AREProceduralEnvironmentActor() { PrimaryActorTick.bCanEverTick = false; TerrainMesh = CreateDefaultSubobject<UProceduralMeshComponent>(TEXT("TerrainMesh")); RootComponent = TerrainMesh; }
void AREProceduralEnvironmentActor::BeginPlay()
{
    Super::BeginPlay();
    GenerateLaboratoryTerrain();
    BuildResearchCampus();
}

void AREProceduralEnvironmentActor::BuildResearchCampus()
{
    UStaticMesh* Cube = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube"));
    UStaticMesh* Cone = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cone.Cone"));
    UStaticMesh* Cylinder = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cylinder.Cylinder"));
    if (!Cube || !Cone || !Cylinder) return;

    auto Surface = [this](UStaticMesh* Mesh, const TCHAR* Color, bool bCollision)
    {
        auto* Instances = NewObject<UInstancedStaticMeshComponent>(this);
        AddInstanceComponent(Instances);
        Instances->SetupAttachment(RootComponent);
        Instances->SetStaticMesh(Mesh);
        Instances->SetCollisionEnabled(bCollision ? ECollisionEnabled::QueryAndPhysics : ECollisionEnabled::NoCollision);
        auto* Material = Instances->CreateDynamicMaterialInstance(0);
        if (Material) Material->SetVectorParameterValue(TEXT("Color"), FLinearColor::FromSRGBColor(FColor::FromHex(Color)));
        Instances->RegisterComponent();
        return Instances;
    };
    auto Place = [](UInstancedStaticMeshComponent* Batch, FVector Center, FVector Size, float Yaw = 0.0f)
    {
        Batch->AddInstance(FTransform(FRotator(0, Yaw, 0), Center, Size / 100.0));
    };

    auto* Concrete = Surface(Cube, TEXT("A5A298"), true);
    auto* Facade = Surface(Cube, TEXT("CBC5B5"), true);
    auto* Steel = Surface(Cube, TEXT("26343B"), true);
    auto* Timber = Surface(Cube, TEXT("784C32"), true);
    auto* GlazingPanels = Surface(Cube, TEXT("44717A"), true);
    auto* Bark = Surface(Cylinder, TEXT("534537"), false);
    auto* Needles = Surface(Cone, TEXT("264733"), false);
    auto* YoungNeedles = Surface(Cone, TEXT("3B5B39"), false);

    Place(Concrete, FVector(-1130, 0, 1), FVector(1100, 380, 4));
    for (int32 X = -1600; X <= -650; X += 100)
        Place(Steel, FVector(X, 0, 3), FVector(2, 376, 1));

    // The west entrance opens onto the shared world's origin and its apparatus.
    Place(Concrete, FVector(25, 0, -10), FVector(1250, 1080, 20));
    Place(Timber, FVector(25, 0, 367), FVector(1280, 1120, 26));
    Place(Steel, FVector(25, 0, 389), FVector(1320, 1150, 18));
    Place(Facade, FVector(635, 0, 172), FVector(34, 1060, 345));
    Place(Facade, FVector(-600, 0, 308), FVector(34, 1060, 100));
    Place(Steel, FVector(-647, 0, 267), FVector(190, 475, 16));
    for (int32 Side : {-1, 1})
    {
        Place(Facade, FVector(-600, Side * 347, 132), FVector(34, 370, 263));
        Place(Facade, FVector(25, Side * 528, 47), FVector(1240, 34, 95));
        Place(Facade, FVector(25, Side * 528, 317), FVector(1240, 34, 74));
        for (int32 X = -500; X <= 500; X += 200)
        {
            Place(Steel, FVector(X - 100, Side * 528, 186), FVector(12, 28, 192));
            Place(GlazingPanels, FVector(X, Side * 528, 188), FVector(185, 10, 181));
        }
        Place(Steel, FVector(620, Side * 528, 186), FVector(16, 32, 192));
        Place(Steel, FVector(-598, Side * 157, 132), FVector(45, 14, 264));

        // Fixtures sit outside the clear mechanics floor around the origin.
        Place(Timber, FVector(245, Side * 385, 87), FVector(390, 108, 9));
        for (int32 X : {66, 424})
            for (int32 Y : {344, 426})
                Place(Steel, FVector(X, Side * Y, 42), FVector(8, 8, 84));
        Place(Steel, FVector(245, Side * 426, 135), FVector(380, 9, 78));
        Place(Timber, FVector(245, Side * 414, 177), FVector(390, 51, 8));
    }

    // The reference mechanics template supplies the pivot and bob. This frame
    // gives the pivot a visible support while leaving the solver in charge.
    Place(Steel, FVector(-120, 88, 133), FVector(8, 8, 266));
    Place(Steel, FVector(-120, 42, 263), FVector(8, 98, 8));
    Place(Concrete, FVector(-120, 88, 4), FVector(46, 34, 8));

    FRandomStream Random(66573);
    for (int32 Index = 0; Index < 140; ++Index)
    {
        const float X = Random.FRandRange(-5700.0f, 5700.0f);
        const float Y = Random.FRandRange(-5700.0f, 5700.0f);
        if (FMath::Abs(Y) < 1400 || FVector2D(X, Y).SizeSquared() < FMath::Square(1900.0)) continue;
        const float Height = Random.FRandRange(280.0f, 610.0f);
        FHitResult Ground;
        const auto QueryStart = FVector(X, Y, 1000);
        if (!GetWorld()->LineTraceSingleByChannel(Ground, QueryStart, FVector(X, Y, -1000), ECC_Visibility)) continue;
        const FVector Base = Ground.ImpactPoint;
        Place(Bark, Base + FVector(0, 0, Height * 0.34), FVector(17, 17, Height * 0.68));
        for (int32 Tier = 0; Tier < 3; ++Tier)
        {
            const float Width = Height * (0.42f - Tier * 0.09f);
            Place(Index % 3 == 0 ? YoungNeedles : Needles,
                Base + FVector(0, 0, Height * (0.46f + Tier * 0.16f)), FVector(Width, Width, Height * 0.53f), Index * 27.0f);
        }
    }
}

void AREProceduralEnvironmentActor::GenerateLaboratoryTerrain(int32 GridSize, float CellSizeCm, float LabFlatRadiusCm)
{
    TArray<FVector> V, N; TArray<int32> T; TArray<FVector2D> UV; TArray<FLinearColor> C;
    const float Half = 0.5f * GridSize * CellSizeCm;
    for (int32 y = 0; y <= GridSize; ++y)
        for (int32 x = 0; x <= GridSize; ++x)
        {
            const float X = x * CellSizeCm - Half, Y = y * CellSizeCm - Half;
            const float Blend = FMath::Clamp((FMath::Sqrt(X * X + Y * Y) - LabFlatRadiusCm) / 1200.0f, 0.0f, 1.0f);
            const float Z = Blend * (140.0f * FMath::Sin(X * 0.0012f) * FMath::Cos(Y * 0.0012f) + 60.0f * FMath::Sin((X + Y) * 0.0025f));
            V.Add(FVector(X, Y, Z)); N.Add(FVector::UpVector); UV.Add(FVector2D(float(x), float(y)));
            C.Add(Blend < 0.05f ? FLinearColor(0.14f, 0.16f, 0.19f, 1.0f) : FLinearColor(0.18f, 0.22f, 0.20f, 1.0f));
        }
    const int32 Stride = GridSize + 1;
    for (int32 y = 0; y < GridSize; ++y)
        for (int32 x = 0; x < GridSize; ++x)
        {
            const int32 i0 = y * Stride + x, i1 = i0 + 1, i2 = i0 + Stride, i3 = i2 + 1;
            T.Add(i0); T.Add(i2); T.Add(i1); T.Add(i1); T.Add(i2); T.Add(i3);
        }
    TArray<FProcMeshTangent> Tan;
    UKismetProceduralMeshLibrary::CalculateTangentsForMesh(V, T, UV, N, Tan);
    TerrainMesh->CreateMeshSection_LinearColor(0, V, T, N, UV, C, Tan, true);
    if (auto* Ground = LoadObject<UMaterialInterface>(nullptr, TEXT("/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial")))
    {
        TerrainMesh->SetMaterial(0, Ground);
        if (auto* Material = TerrainMesh->CreateDynamicMaterialInstance(0))
            Material->SetVectorParameterValue(TEXT("Color"), FLinearColor::FromSRGBColor(FColor::FromHex(TEXT("657052"))));
    }
}
