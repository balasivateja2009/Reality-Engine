#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "ProceduralMeshComponent.h"
#include "REProceduralEnvironmentActor.generated.h"

UCLASS()
class REALITYENGINE_API AREProceduralEnvironmentActor : public AActor
{
    GENERATED_BODY()
public:
    AREProceduralEnvironmentActor();
    virtual void BeginPlay() override;
    UFUNCTION(BlueprintCallable, Category = "RealityEngine|Environment")
    void GenerateLaboratoryTerrain(int32 GridSize = 64, float CellSizeCm = 200.0f, float LabFlatRadiusCm = 1800.0f);
protected:
    UPROPERTY(VisibleAnywhere, BlueprintReadOnly) TObjectPtr<UProceduralMeshComponent> TerrainMesh;
private:
    void BuildResearchCampus();
};
