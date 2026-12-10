#include "World/REPhysicalEntityActor.h"
#include "DrawDebugHelpers.h"
#include "Engine/StaticMesh.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "UObject/ConstructorHelpers.h"

AREPhysicalEntityActor::AREPhysicalEntityActor()
{
    PrimaryActorTick.bCanEverTick = true;
    MeshComp = CreateDefaultSubobject<UStaticMeshComponent>(TEXT("ScientificGeometry"));
    RootComponent = MeshComp;
    MeshComp->SetCollisionProfileName(TEXT("BlockAllDynamic"));
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Box(TEXT("/Engine/BasicShapes/Cube.Cube"));
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Sphere(TEXT("/Engine/BasicShapes/Sphere.Sphere"));
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Cylinder(TEXT("/Engine/BasicShapes/Cylinder.Cylinder"));
    static ConstructorHelpers::FObjectFinder<UStaticMesh> Cone(TEXT("/Engine/BasicShapes/Cone.Cone"));
    BoxMesh = Box.Object;
    SphereMesh = Sphere.Object;
    CylinderMesh = Cylinder.Object;
    ConeMesh = Cone.Object;
}

void AREPhysicalEntityActor::ConfigureFromDescriptor(const FREEntityDescriptor& InDesc)
{
    Descriptor = InDesc;
    SetActorLocationAndRotation(InDesc.LocationCm, InDesc.Orientation);
    CurrentVelocityCmS = InDesc.VelocityCmS;
    bHasSimulationSample = false;
    CurrentAccelCmS2 = FVector::ZeroVector;
    CurrentForceN = FVector::ZeroVector;
    TrajectoryHistoryCm.Reset();
    TrajectoryHistoryCm.Add(InDesc.LocationCm);

    UStaticMesh* Shape = nullptr;
    FVector SizeCm = FVector::OneVector;
    if (InDesc.GeometryType == TEXT("box"))
    {
        Shape = BoxMesh;
        SizeCm = InDesc.BoxSizeCm;
    }
    else if (InDesc.GeometryType == TEXT("sphere"))
    {
        Shape = SphereMesh;
        SizeCm = FVector(InDesc.RadiusCm * 2.0);
    }
    else if (InDesc.GeometryType == TEXT("cylinder"))
    {
        Shape = CylinderMesh;
        SizeCm = FVector(InDesc.RadiusCm * 2.0, InDesc.RadiusCm * 2.0, InDesc.HeightCm);
    }
    if (MeshComp->GetStaticMesh() != Shape)
    {
        MeshComp->SetMaterial(0, nullptr);
        MeshComp->SetStaticMesh(Shape);
    }
    MeshComp->SetCollisionEnabled(Shape ? ECollisionEnabled::QueryAndPhysics : ECollisionEnabled::NoCollision);
    SetActorScale3D(InDesc.Scale * SizeCm / 100.0);
    if (Shape)
    {
        auto* Material = Cast<UMaterialInstanceDynamic>(MeshComp->GetMaterial(0));
        if (!Material) Material = MeshComp->CreateDynamicMaterialInstance(0);
        if (Material) Material->SetVectorParameterValue(TEXT("Color"), InDesc.Color);
    }
}

void AREPhysicalEntityActor::ApplySimulatedState(const FVector& NewLocationCm, const FQuat& NewOrientation, const FVector& NewVelocityCmS, const FVector& NewAccelCmS2, const FVector& NewForceN)
{
    SetActorLocationAndRotation(NewLocationCm, NewOrientation);
    bHasSimulationSample = true;
    CurrentVelocityCmS = NewVelocityCmS;
    CurrentAccelCmS2 = NewAccelCmS2;
    CurrentForceN = NewForceN;
    if (TrajectoryHistoryCm.Num() == 0 || FVector::DistSquared(TrajectoryHistoryCm.Last(), NewLocationCm) > 4.0f)
    {
        TrajectoryHistoryCm.Add(NewLocationCm);
        if (TrajectoryHistoryCm.Num() > 512) TrajectoryHistoryCm.RemoveAt(0);
    }
}

void AREPhysicalEntityActor::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    UWorld* W = GetWorld();
    if (!W) return;
    if (bShowOverlays)
    {
        for (int32 i = 1; i < TrajectoryHistoryCm.Num(); ++i)
            DrawDebugLine(W, TrajectoryHistoryCm[i - 1], TrajectoryHistoryCm[i], REPalette::TrajectorySim(), false, -1.0f, 0, 2.0f);
        const FVector Start = GetActorLocation();
        if (CurrentVelocityCmS.SizeSquared() > 1.0f)
            DrawDebugDirectionalArrow(W, Start, Start + CurrentVelocityCmS * 0.25f, 15.0f, REPalette::VelocityCyan(), false, -1.0f, 0, 2.5f);
        if (CurrentAccelCmS2.SizeSquared() > 1.0f)
            DrawDebugDirectionalArrow(W, Start, Start + CurrentAccelCmS2 * 0.12f, 12.0f, REPalette::AccelAmber(), false, -1.0f, 0, 2.0f);
        if (CurrentForceN.SizeSquared() > 0.01f)
            DrawDebugDirectionalArrow(W, Start, Start + CurrentForceN * 8.0f, 12.0f, REPalette::ForceOrange(), false, -1.0f, 0, 2.0f);
    }
    for (const FVector& Pt : Descriptor.PointCloudCm)
        DrawDebugPoint(W, Pt, 5.0f, REPalette::AccelAmber(), false, -1.0f);
    if (bSelected && MeshComp->GetStaticMesh())
        DrawDebugBox(W, MeshComp->Bounds.Origin, MeshComp->Bounds.BoxExtent + FVector(3), FColor(0x60, 0xA5, 0xFA), false, -1.0f, 0, 2.5f);
}
