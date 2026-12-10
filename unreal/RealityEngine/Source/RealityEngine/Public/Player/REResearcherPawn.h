#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "Camera/CameraComponent.h"
#include "GameFramework/SpringArmComponent.h"
#include "World/REPhysicalEntityActor.h"
#include "REResearcherPawn.generated.h"

UENUM(BlueprintType)
enum class ERECameraMode : uint8 { FirstPerson, ThirdPerson, FreeCamera };

UCLASS()
class REALITYENGINE_API AREResearcherPawn : public ACharacter
{
    GENERATED_BODY()
public:
    AREResearcherPawn();
    virtual void SetupPlayerInputComponent(UInputComponent* PlayerInputComponent) override;
    UFUNCTION(BlueprintCallable) void SwitchCameraMode();
    UFUNCTION(BlueprintCallable) void ToggleFlyMode();
    UFUNCTION(BlueprintCallable) void TeleportAlongView();
    UFUNCTION(BlueprintCallable) void SelectOrGrabEntity();
protected:
    UPROPERTY(VisibleAnywhere) TObjectPtr<USpringArmComponent> SpringArm;
    UPROPERTY(VisibleAnywhere) TObjectPtr<UCameraComponent> CameraComp;
    ERECameraMode CameraMode = ERECameraMode::FirstPerson;
    void MoveForward(float Value); void MoveRight(float Value); void MoveUp(float Value);
    void HandleTogglePauseSim(); void HandleUndo(); void HandleRedo();
    void StartSprint();
    void StopSprint();
    void StartCrouch();
    void StopCrouch();
    void StepSimulation();
    void ToggleOverlays();
    void MoveSelectionAlongView();
    void ToggleTools();
};
