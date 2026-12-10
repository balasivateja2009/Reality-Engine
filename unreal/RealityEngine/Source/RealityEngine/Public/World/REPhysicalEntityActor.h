#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "Components/StaticMeshComponent.h"
#include "Core/REWorldTypes.h"
#include "REPhysicalEntityActor.generated.h"

UCLASS()
class REALITYENGINE_API AREPhysicalEntityActor : public AActor
{
    GENERATED_BODY()
public:
    AREPhysicalEntityActor();
    UFUNCTION(BlueprintCallable) void ConfigureFromDescriptor(const FREEntityDescriptor& InDesc);
    UFUNCTION(BlueprintCallable) void ApplySimulatedState(const FVector& NewLocationCm, const FQuat& NewOrientation, const FVector& NewVelocityCmS, const FVector& NewAccelCmS2, const FVector& NewForceN);
    UFUNCTION(BlueprintCallable) void SetSelected(bool bInSelected) { bSelected = bInSelected; }
    UFUNCTION(BlueprintCallable) void SetShowOverlays(bool bInShow) { bShowOverlays = bInShow; }
    const FREEntityDescriptor& GetDescriptor() const { return Descriptor; }
    double GetScientificSpeedMps() const { return CurrentVelocityCmS.Size() * 0.01; }
    double GetScientificAccelerationMps2() const { return CurrentAccelCmS2.Size() * 0.01; }
    double GetScientificForceN() const { return CurrentForceN.Size(); }
    bool HasSimulationSample() const { return bHasSimulationSample; }
    virtual void Tick(float DeltaSeconds) override;
protected:
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly) TObjectPtr<UStaticMeshComponent> MeshComp;
    UPROPERTY(BlueprintReadOnly) FREEntityDescriptor Descriptor;
    TArray<FVector> TrajectoryHistoryCm;
    FVector CurrentVelocityCmS = FVector::ZeroVector;
    FVector CurrentAccelCmS2 = FVector::ZeroVector;
    FVector CurrentForceN = FVector::ZeroVector;
    bool bSelected = false;
    bool bShowOverlays = false;
    bool bHasSimulationSample = false;
private:
    UPROPERTY() TObjectPtr<UStaticMesh> BoxMesh;
    UPROPERTY() TObjectPtr<UStaticMesh> SphereMesh;
    UPROPERTY() TObjectPtr<UStaticMesh> CylinderMesh;
    UPROPERTY() TObjectPtr<UStaticMesh> ConeMesh;
};
